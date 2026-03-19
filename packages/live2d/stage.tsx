import React, { useEffect, useMemo, useRef, useState } from "react";

export type StageState = "idle" | "thinking" | "speaking";

export type Live2DMapping = {
  model: { url: string; scale?: number; anchor?: { x: number; y: number } };
  params: Record<
    string,
    { name: string; min?: number; max?: number; smooth_ms?: number }
  >;
  viseme_map?: Record<string, Record<string, number>>;
  fallback_rms?: { enabled: boolean; attack_ms?: number; release_ms?: number; gain?: number };
};

export type Live2DStageProps = {
  /** mapping.json 的 URL（可来自 MinIO/CDN/公网） */
  mappingUrl?: string;
  /** 渐进加载封面图（可选） */
  coverUrl?: string;
  /** Live2D model3.json 的 URL（可选）。提供则尝试真实渲染；失败回退占位渲染 */
  modelUrl?: string;
  state: StageState;
  /** 直接给定嘴巴开合（0~1），用于 RMS/viseme 驱动 */
  mouthOpen?: number;
  debug?: boolean;
};

type LoadPhase = "init" | "loading_mapping" | "ready" | "error";

export function Live2DStage(props: Live2DStageProps) {
  const { mappingUrl, coverUrl, modelUrl, state, mouthOpen, debug } = props;
  const [phase, setPhase] = useState<LoadPhase>("init");
  const [mapping, setMapping] = useState<Live2DMapping | null>(null);
  const [error, setError] = useState<string>("");
  const [live2dError, setLive2dError] = useState<string>("");
  const [live2dReady, setLive2dReady] = useState<boolean>(false);
  const [pixiVer, setPixiVer] = useState<string>("");
  const [live2dStep, setLive2dStep] = useState<string>("");
  const canvasHostRef = useRef<HTMLDivElement | null>(null);
  const live2dRef = useRef<any>(null);
  const pixiAppRef = useRef<any>(null);
  const live2dDiagRef = useRef<{ hasCoreSetter: boolean; lastSetOk: boolean; lastErr: string }>({
    hasCoreSetter: false,
    lastSetOk: false,
    lastErr: "",
  });
  const paramCacheRef = useRef<{
    mouthParam?: string;
    mouthFormParam?: string;
    eyeL?: string;
    eyeR?: string;
    headX?: string;
    headY?: string;
  }>({});

  const rafRef = useRef<number | null>(null);
  const tickerUnsubRef = useRef<(() => void) | null>(null);
  const [driveSnap, setDriveSnap] = useState<{ mouth: number; blink: number; headX: number; headY: number }>({
    mouth: 0,
    blink: 1,
    headX: 0,
    headY: 0,
  });
  const snapThrottleRef = useRef<number>(0);
  const targetMouth = useMemo(() => {
    if (typeof mouthOpen === "number" && Number.isFinite(mouthOpen)) {
      return Math.max(0, Math.min(1, mouthOpen));
    }
    return state === "speaking" ? 0.65 : 0;
  }, [mouthOpen, state]);

  const blinkRef = useRef({ t: 0, phase: 0 }); // simple blink state
  const headRef = useRef({ x: 0, y: 0 });
  const driveRef = useRef({
    mouth: 0,
    blink: 1,
    headX: 0,
    headY: 0,
    lastTs: 0,
  });

  useEffect(() => {
    let aborted = false;
    async function load() {
      setError("");
      setMapping(null);
      if (!mappingUrl) {
        setPhase("ready");
        return;
      }
      setPhase("loading_mapping");
      try {
        const resp = await fetch(mappingUrl);
        if (!resp.ok) throw new Error(`load mapping failed: ${resp.status}`);
        const data = (await resp.json()) as Live2DMapping;
        if (aborted) return;
        setMapping(data);
        setPhase("ready");
      } catch (e) {
        if (aborted) return;
        setPhase("error");
        setError(e instanceof Error ? e.message : "unknown error");
      }
    }
    load();
    return () => {
      aborted = true;
    };
  }, [mappingUrl]);

  useEffect(() => {
    // 真实 Live2D 渲染（Pixi + pixi-live2d-display）
    // 若 modelUrl 为空则不初始化；初始化失败则回退占位渲染
    let disposed = false;
    let stepLocal = "";

    function withTimeout<T>(p: Promise<T>, ms: number, label: string): Promise<T> {
      return new Promise<T>((resolve, reject) => {
        const t = setTimeout(() => reject(new Error(`${label} 超时（>${ms}ms）`)), ms);
        p.then(
          (v) => {
            clearTimeout(t);
            resolve(v);
          },
          (e) => {
            clearTimeout(t);
            reject(e);
          },
        );
      });
    }

    function setStep(s: string) {
      stepLocal = s;
      setLive2dStep(s);
    }

    async function fetchJsonWithFallback(
      url: string,
      ms: number,
    ): Promise<{ json: any; finalUrl: string }> {
      const candidates: string[] = [];
      // 对已知示例模型，优先走本地静态资源，避免外网 CDN 波动
      if (/\/Resources\/Hiyori\/Hiyori\.model3\.json(\?|$)/.test(url) || /Hiyori\.model3\.json(\?|$)/.test(url)) {
        candidates.push("/live2d/Hiyori/Hiyori.model3.json");
      }
      candidates.push(url);
      try {
        const u = new URL(url);
        // jsDelivr 在部分网络环境下 fastly 节点不稳定，自动回退到主域名
        if (u.hostname === "fastly.jsdelivr.net") {
          const u2 = new URL(url);
          u2.hostname = "cdn.jsdelivr.net";
          candidates.push(u2.toString());
        }
      } catch {}

      let lastErr: any = null;
      for (const cand of candidates) {
        // 每个候选 URL 最多重试 2 次（总 3 次）
        for (let attempt = 1; attempt <= 3; attempt++) {
          if (disposed) throw new Error("aborted");
          const ctrl = typeof AbortController !== "undefined" ? new AbortController() : null;
          try {
            const resp = await withTimeout(
              fetch(cand, {
                signal: ctrl?.signal,
                cache: "no-store",
                // 某些跨域场景需要显式 CORS
                mode: "cors",
              } as any),
              ms,
              `fetch(${cand})`,
            );
            if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
            const json = await resp.json();
            return { json, finalUrl: cand };
          } catch (e) {
            lastErr = e;
            try {
              ctrl?.abort();
            } catch {}
            // 小退避
            await new Promise((r) => setTimeout(r, 250 * attempt));
          }
        }
      }
      throw lastErr instanceof Error ? lastErr : new Error(String(lastErr || "fetch failed"));
    }

    async function init() {
      if (!modelUrl) return;
      if (!canvasHostRef.current) return;

      try {
        setLive2dReady(false);
        setLive2dError("");
        setStep("check_cubism_core");
        // Cubism4 运行时必须先加载 live2dcubismcore.min.js（会挂到 window.Live2DCubismCore）
        if (typeof window !== "undefined") {
          const w = window as any;
          if (!w.Live2DCubismCore) {
            throw new Error("缺少 Live2D Cubism Core（live2dcubismcore.min.js）。请刷新页面或检查网络/脚本注入。");
          }
        }

        // 注意：model3.json 属于 Cubism 3/4 模型，需要使用 `pixi-live2d-display/cubism4`。
        // 且必须先把 PIXI 暴露到 window 上，再加载 live2d 模块（模块初始化会读取全局 PIXI / ticker 等）。
        setStep("import_pixi");
        const PIXI = await import("pixi.js");
        if (disposed) return;

        if (typeof window !== "undefined") {
          const w = window as any;
          if (!w.PIXI) w.PIXI = PIXI;
        }

        setStep("import_live2d_cubism4");
        const live2d = await import("pixi-live2d-display/cubism4");
        if (disposed) return;
        try {
          setPixiVer(String((PIXI as any).VERSION || (PIXI as any).version || ""));
        } catch {}

        // 如果是按需/模块化导入，显式注册 ticker 更稳（不会影响已注册场景）
        setStep("register_ticker");
        try {
          const Ticker = (PIXI as any).Ticker;
          if (Ticker && (live2d as any).Live2DModel?.registerTicker) {
            (live2d as any).Live2DModel.registerTicker(Ticker);
          }
        } catch {}

        // 清理旧实例
        setStep("destroy_previous");
        if (pixiAppRef.current) {
          try {
            pixiAppRef.current.destroy(true);
          } catch {}
          pixiAppRef.current = null;
        }
        canvasHostRef.current.innerHTML = "";

        // Pixi 兼容初始化：
        // - v8 推荐 `new Application(); await app.init({...})`，canvas 在 `app.canvas`
        // - v6/v7 使用 `new Application({...})`，canvas 在 `app.view`
        setStep("init_pixi_app");
        const initOptions = {
          backgroundAlpha: 0,
          resizeTo: canvasHostRef.current as any,
          antialias: true,
        };

        let app: any;
        const AppCtor: any = (PIXI as any).Application;
        const hasInit = !!AppCtor?.prototype?.init;
        if (hasInit) {
          app = new AppCtor();
          await app.init(initOptions);
        } else {
          app = new AppCtor(initOptions);
        }
        if (disposed) {
          try {
            app.destroy(true);
          } catch {}
          return;
        }
        pixiAppRef.current = app;
        const viewEl = (app as any).canvas || (app as any).view;
        if (!viewEl) {
          throw new Error("Pixi 初始化失败：未找到渲染画布（app.canvas/app.view）。请检查 pixi.js 版本是否与构建产物一致。");
        }
        canvasHostRef.current.appendChild(viewEl as any);

        // 部分版本需要先等待 Cubism4 框架 ready，否则 from() 可能卡住
        setStep("cubism4_ready");
        const cubism4Ready = (live2d as any).cubism4Ready;
        if (typeof cubism4Ready === "function") {
          await withTimeout(Promise.resolve(cubism4Ready()), 8000, "cubism4Ready()");
        }

        // 先手动拉取 settings JSON，并把所有相对路径转为绝对 URL，避免库内部相对路径解析导致的卡死/挂起
        setStep("fetch_settings");
        const fetched = await fetchJsonWithFallback(modelUrl, 30000);
        const settingsJson = fetched.json;

        setStep("rewrite_settings_urls");
        // pixi-live2d-display 要求 settings JSON 包含 `url` 字段（用于 resolveURL）。
        // 这里用“实际命中的 URL”作为基准，并确保是绝对 URL。
        const resolvedSettingsUrl =
          typeof window !== "undefined"
            ? new URL(fetched.finalUrl, window.location.href).toString()
            : fetched.finalUrl;
        settingsJson.url = resolvedSettingsUrl;

        const baseUrl = new URL(resolvedSettingsUrl);
        baseUrl.pathname = baseUrl.pathname.replace(/\/[^/]*$/, "/");
        const settingsBaseUrl = baseUrl.toString();

        function abs(p: any): any {
          if (typeof p !== "string") return p;
          // 允许 data: / blob: / http(s): 直接通过
          if (/^(https?:)?\/\//i.test(p) || /^data:/i.test(p) || /^blob:/i.test(p)) return p;
          try {
            return new URL(p, settingsBaseUrl).toString();
          } catch {
            return p;
          }
        }

        // Cubism 3/4 settings（model3.json）
        if (settingsJson?.FileReferences) {
          const fr = settingsJson.FileReferences;
          if (fr.Moc) fr.Moc = abs(fr.Moc);
          if (Array.isArray(fr.Textures)) fr.Textures = fr.Textures.map(abs);
          if (fr.Physics) fr.Physics = abs(fr.Physics);
          if (fr.Pose) fr.Pose = abs(fr.Pose);
          if (fr.UserData) fr.UserData = abs(fr.UserData);
          if (fr.DisplayInfo) fr.DisplayInfo = abs(fr.DisplayInfo);
          if (fr.Expressions) {
            // 有的模型 expressions 是数组，有的是对象；两种都兼容
            if (Array.isArray(fr.Expressions)) {
              fr.Expressions = fr.Expressions.map((x: any) => ({ ...x, File: abs(x?.File) }));
            } else if (typeof fr.Expressions === "object") {
              for (const k of Object.keys(fr.Expressions)) {
                if (fr.Expressions[k]?.File) fr.Expressions[k].File = abs(fr.Expressions[k].File);
              }
            }
          }
          if (fr.Motions && typeof fr.Motions === "object") {
            for (const group of Object.keys(fr.Motions)) {
              const arr = fr.Motions[group];
              if (Array.isArray(arr)) {
                for (const m of arr) {
                  if (m?.File) m.File = abs(m.File);
                }
              }
            }
          }
        }

        setStep("load_model");
        const model = await withTimeout(
          Promise.resolve((live2d as any).Live2DModel.from(settingsJson, { crossOrigin: "anonymous" })),
          20000,
          "Live2DModel.from(settingsJson)",
        );
        if (disposed) return;
        live2dRef.current = model;
        // 模型切换/重载时清空参数缓存（避免不同模型参数名不一致导致嘴型失效）
        paramCacheRef.current = {};

        app.stage.addChild(model as any);

        // 开启交互（用于点击触发 motion；不影响 pointerEvents=none 的外层容器）
        try {
          app.stage.interactive = true;
          (model as any).interactive = true;
          (model as any).buttonMode = true;
        } catch {}

        // 自动布局：如果没有提供 mapping 的 anchor/scale，则按画布高度自适配，避免只看到局部
        const layout = () => {
          const ax = mapping?.model?.anchor?.x ?? 0.5;
          const ay = mapping?.model?.anchor?.y ?? 1.0;
          model.anchor?.set?.(ax, ay);

          // 先归一化一次，拿到模型 bounds，再做 fit
          model.scale?.set?.(1);
          // 强制一次更新，避免 bounds 取到旧值
          try {
            model.updateTransform?.();
          } catch {}
          const b = model.getLocalBounds?.() || { width: 0, height: 0 };

          // 目标：模型高度占画布 92%（留一点顶部空间）
          const targetH = Math.max(100, (app.renderer?.height || 0) * 0.92);
          const fit = b.height > 0 ? targetH / b.height : 1;
          const extra = mapping?.model?.scale ?? 1.0;
          const s = Math.max(0.05, Math.min(10, fit * extra));
          model.scale?.set?.(s);

          model.x = (app.renderer?.width || 0) / 2;
          model.y = (app.renderer?.height || 0);
        };

        layout();

        // 自动播放一个“待机/呼吸”动作组，确保模型（尤其是手/身体）有明显动画。
        // 注意：不同模型 motion 组命名不同，这里做多种兼容与回退。
        setStep("start_idle_motion");
        try {
          const motionsObj = settingsJson?.FileReferences?.Motions;
          const groups = motionsObj && typeof motionsObj === "object" ? Object.keys(motionsObj) : [];
          const preferredGroup =
            groups.find((g) => /^idle$/i.test(g)) ||
            groups.find((g) => /idle/i.test(g)) ||
            groups.find((g) => /tap/i.test(g)) ||
            groups[0] ||
            "";

          // 兼容 1：对外暴露 motion(group, index, priority?)
          const anyModel: any = model as any;
          if (typeof anyModel.motion === "function" && preferredGroup) {
            try {
              anyModel.motion(preferredGroup);
            } catch {
              try {
                anyModel.motion("Idle");
              } catch {}
            }
          } else {
            // 兼容 2：内部 motionManager.startRandomMotion(group, priority)
            const mm = anyModel.internalModel?.motionManager || anyModel.internalModel?._motionManager;
            if (mm?.startRandomMotion && preferredGroup) {
              try {
                mm.startRandomMotion(preferredGroup, 1);
              } catch {}
            }
          }

          // 点击模型触发一个动作（优先 TapBody / Tap）
          try {
            const tapGroup =
              groups.find((g) => /^tapbody$/i.test(g)) ||
              groups.find((g) => /^tap$/i.test(g)) ||
              groups.find((g) => /tap/i.test(g)) ||
              preferredGroup;
            if (tapGroup && typeof anyModel.on === "function" && typeof anyModel.motion === "function") {
              anyModel.on("pointertap", () => {
                try {
                  anyModel.motion(tapGroup);
                } catch {}
              });
            }
          } catch {}
        } catch {}

        // 尺寸变化时自动重新布局（窗口缩放/面板拖拽）
        let ro: ResizeObserver | null = null;
        try {
          if (typeof ResizeObserver !== "undefined" && canvasHostRef.current) {
            ro = new ResizeObserver(() => {
              if (disposed) return;
              try {
                layout();
              } catch {}
            });
            ro.observe(canvasHostRef.current);
          }
        } catch {}

        // 确保卸载时清理 observer
        (app as any).__live2d_resize_observer__ = ro;

        setLive2dReady(true);
        setStep("ready");
        setPhase("ready");
        setError("");
        setLive2dError("");
      } catch (e) {
        if (disposed) return;
        setLive2dReady(false);
        const msg = e instanceof Error ? e.message : "live2d init error";
        setLive2dError(`${msg}（step=${stepLocal || "unknown"}）`);
        setStep("error");
        // 不强制把 phase 设为 error：仍允许占位渲染展示
      }
    }

    init();
    return () => {
      disposed = true;
      setLive2dReady(false);
      if (pixiAppRef.current) {
        try {
          const ro = (pixiAppRef.current as any).__live2d_resize_observer__ as ResizeObserver | null;
          try {
            ro?.disconnect();
          } catch {}
          pixiAppRef.current.destroy(true);
        } catch {}
        pixiAppRef.current = null;
      }
      live2dRef.current = null;
      if (canvasHostRef.current) canvasHostRef.current.innerHTML = "";
    };
  }, [modelUrl, mapping]);

  useEffect(() => {
    // 驱动真实 Live2D：将嘴型/眨眼/头部摆动映射到 Live2D 参数。
    function clamp(v: number, min: number, max: number) {
      return Math.max(min, Math.min(max, v));
    }

    function lerp(cur: number, target: number, alpha: number) {
      return cur + (target - cur) * alpha;
    }

    function smoothAlpha(dtMs: number, smoothMs: number) {
      if (smoothMs <= 0) return 1;
      return 1 - Math.exp(-dtMs / smoothMs);
    }

    function resolveIdHandle(model: any, core: any, id: string): any {
      // 不同版本挂载位置不同，尽量兼容
      const idm =
        model?.internalModel?.idManager ||
        model?.internalModel?._idManager ||
        model?.idManager ||
        core?.idManager ||
        core?._idManager;
      if (idm && typeof idm.getId === "function") {
        try {
          return idm.getId(id);
        } catch {
          return id;
        }
      }
      return id;
    }

    function trySetById(model: any, core: any, id: string, value: number): boolean {
      if (!core?.setParameterValueById) return false;
      try {
        const handle = resolveIdHandle(model, core, id);
        // 某些版本支持 (id, value, weight)
        if (core.setParameterValueById.length >= 3) core.setParameterValueById(handle, value, 1);
        else core.setParameterValueById(handle, value);
        return true;
      } catch {
        return false;
      }
    }

    function tryGetById(model: any, core: any, id: string): number | null {
      if (!core) return null;
      try {
        if (typeof core.getParameterValueById === "function") {
          const handle = resolveIdHandle(model, core, id);
          return core.getParameterValueById(handle);
        }
      } catch {}
      return null;
    }

    function resolveParamId(model: any, core: any, preferred: string | undefined, fallbacks: string[]): string | undefined {
      const candidates = [
        ...(preferred && typeof preferred === "string" && preferred.trim() ? [preferred.trim()] : []),
        ...fallbacks,
      ].filter(Boolean);

      // 1) 能读回（getParameterValueById）时：通过“写入后读回”判断是否命中
      const canRead = typeof core?.getParameterValueById === "function";
      if (canRead) {
        for (const id of candidates) {
          const before = tryGetById(model, core, id);
          if (before === null || !Number.isFinite(before)) continue;
          const probe = before === 0 ? 0.23 : 0;
          if (!trySetById(model, core, id, probe)) continue;
          const after = tryGetById(model, core, id);
          // 命中：写入后能读到接近 probe
          if (after !== null && Number.isFinite(after) && Math.abs(after - probe) < 0.12) {
            return id;
          }
        }
      }

      // 2) 读不回时：退化为“能 set 不报错”即认为可用
      for (const id of candidates) {
        if (trySetById(model, core, id, 0)) return id;
      }
      return preferred;
    }

    function tick(ts: number) {
      // blink (0..1 open), head sway
      blinkRef.current.t += 1;
      if (blinkRef.current.t > 180 + Math.random() * 120) {
        blinkRef.current.t = 0;
        blinkRef.current.phase = 1;
      }
      if (blinkRef.current.phase > 0) {
        blinkRef.current.phase += 1;
        if (blinkRef.current.phase > 10) blinkRef.current.phase = 0;
      }
      const blinkTarget = blinkRef.current.phase === 0 ? 1 : Math.max(0, 1 - blinkRef.current.phase / 10);
      const sway = Math.sin((ts || 0) / 1200) * 8;
      headRef.current.x = sway;
      headRef.current.y = Math.sin((ts || 0) / 1600) * 4;

      // 统一驱动值：按 mapping 限幅 + smooth_ms 平滑
      const dt = driveRef.current.lastTs ? Math.max(8, ts - driveRef.current.lastTs) : 16;
      driveRef.current.lastTs = ts;

      const mouthCfg = mapping?.params?.["mouth_open"];
      const blinkCfg = mapping?.params?.["eye_blink_l"];
      const hxCfg = mapping?.params?.["head_x"];
      const hyCfg = mapping?.params?.["head_y"];

      const mouthAlpha = smoothAlpha(dt, mouthCfg?.smooth_ms ?? 60);
      driveRef.current.mouth = lerp(
        driveRef.current.mouth,
        clamp(targetMouth, mouthCfg?.min ?? 0, mouthCfg?.max ?? 1),
        mouthAlpha,
      );

      const blinkAlpha = smoothAlpha(dt, blinkCfg?.smooth_ms ?? 80);
      driveRef.current.blink = lerp(
        driveRef.current.blink,
        clamp(blinkTarget, blinkCfg?.min ?? 0, blinkCfg?.max ?? 1),
        blinkAlpha,
      );

      const hxAlpha = smoothAlpha(dt, hxCfg?.smooth_ms ?? 120);
      driveRef.current.headX = lerp(
        driveRef.current.headX,
        clamp(headRef.current.x, hxCfg?.min ?? -30, hxCfg?.max ?? 30),
        hxAlpha,
      );

      const hyAlpha = smoothAlpha(dt, hyCfg?.smooth_ms ?? 120);
      driveRef.current.headY = lerp(
        driveRef.current.headY,
        clamp(headRef.current.y, hyCfg?.min ?? -30, hyCfg?.max ?? 30),
        hyAlpha,
      );

      // 驱动真实 Live2D（若已加载）
      const m = live2dRef.current;
      if (m) {
        try {
          const core = m.internalModel?.coreModel || m.internalModel?._coreModel || m.coreModel;
          live2dDiagRef.current.hasCoreSetter = !!core?.setParameterValueById;
          if (core?.setParameterValueById) {
            // 兼容不同模型的参数命名：首次驱动时自动探测并缓存
            if (!paramCacheRef.current.mouthParam) {
              paramCacheRef.current.mouthParam = resolveParamId(m, core, mapping?.params?.["mouth_open"]?.name, [
                "ParamMouthOpenY",
                "ParamMouthOpen",
                "PARAM_MOUTH_OPEN_Y",
                "PARAM_MOUTH_OPEN",
                "MouthOpenY",
                "MouthOpen",
              ]);
              paramCacheRef.current.mouthFormParam = resolveParamId(m, core, mapping?.params?.["mouth_form"]?.name, [
                "ParamMouthForm",
                "PARAM_MOUTH_FORM",
                "MouthForm",
              ]);
              paramCacheRef.current.eyeL = resolveParamId(m, core, mapping?.params?.["eye_blink_l"]?.name, [
                "ParamEyeLOpen",
                "PARAM_EYE_L_OPEN",
                "EyeLOpen",
              ]);
              paramCacheRef.current.eyeR = resolveParamId(m, core, mapping?.params?.["eye_blink_r"]?.name, [
                "ParamEyeROpen",
                "PARAM_EYE_R_OPEN",
                "EyeROpen",
              ]);
              paramCacheRef.current.headX = resolveParamId(m, core, mapping?.params?.["head_x"]?.name, [
                "ParamAngleX",
                "PARAM_ANGLE_X",
                "AngleX",
              ]);
              paramCacheRef.current.headY = resolveParamId(m, core, mapping?.params?.["head_y"]?.name, [
                "ParamAngleY",
                "PARAM_ANGLE_Y",
                "AngleY",
              ]);
            }

            const mouthParam = paramCacheRef.current.mouthParam || "ParamMouthOpenY";
            const mouthFormParam = paramCacheRef.current.mouthFormParam || "ParamMouthForm";
            const eyeL = paramCacheRef.current.eyeL || "ParamEyeLOpen";
            const eyeR = paramCacheRef.current.eyeR || "ParamEyeROpen";
            const headX = paramCacheRef.current.headX || "ParamAngleX";
            const headY = paramCacheRef.current.headY || "ParamAngleY";

            const okMouth = trySetById(m, core, mouthParam, driveRef.current.mouth);
            const okForm = trySetById(m, core, mouthFormParam, 0);
            const okEyeL = trySetById(m, core, eyeL, driveRef.current.blink);
            const okEyeR = trySetById(m, core, eyeR, driveRef.current.blink);
            const okHeadX = trySetById(m, core, headX, driveRef.current.headX);
            const okHeadY = trySetById(m, core, headY, driveRef.current.headY);
            const okAny = okMouth || okForm || okEyeL || okEyeR || okHeadX || okHeadY;
            live2dDiagRef.current.lastSetOk = okAny;
            live2dDiagRef.current.lastErr = okAny ? "" : "参数写入未生效（可能是参数 ID 不存在或需要 idManager.getId）";
          }
        } catch (e) {
          live2dDiagRef.current.lastSetOk = false;
          live2dDiagRef.current.lastErr = e instanceof Error ? e.message : "setParameterValueById failed";
        }
      }

      // 让 debug 面板显示“真实最新值”（ref 变化不会触发 React 重渲染）
      const now = typeof performance !== "undefined" ? performance.now() : ts;
      if (now - snapThrottleRef.current > 120) {
        snapThrottleRef.current = now;
        setDriveSnap({
          mouth: driveRef.current.mouth,
          blink: driveRef.current.blink,
          headX: driveRef.current.headX,
          headY: driveRef.current.headY,
        });
      }

      // 如果走 rAF 驱动：继续下一帧
      if (!tickerUnsubRef.current) rafRef.current = requestAnimationFrame(tick);
    }

    // 优先使用 Pixi 的 ticker：保证写参和渲染同一时钟，避免被内部 update 覆盖
    const app = pixiAppRef.current;
    const ticker = app?.ticker;
    if (ticker && typeof ticker.add === "function") {
      const fn = (delta: number) => {
        // delta 默认 ~1，按 60fps 换算成 ms
        const ts = (typeof performance !== "undefined" ? performance.now() : Date.now()) + delta * (1000 / 60);
        tick(ts);
      };
      try {
        // 低优先级：在 Live2D 模型自身 update/motion 之后写参，避免被覆盖
        ticker.add(fn, undefined, -1000);
      } catch {
        ticker.add(fn);
      }
      tickerUnsubRef.current = () => {
        try {
          ticker.remove(fn);
        } catch {}
      };
    } else {
      rafRef.current = requestAnimationFrame(tick);
    }

    return () => {
      if (tickerUnsubRef.current) {
        try {
          tickerUnsubRef.current();
        } catch {}
        tickerUnsubRef.current = null;
      }
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    };
  }, [targetMouth]);

  return (
    <div style={{ position: "relative", width: "100%", height: "100%", overflow: "hidden" }}>
      <div
        style={{
          position: "absolute",
          inset: 0,
          background: "linear-gradient(135deg, #0b1020, #101b3a)",
          display: "grid",
          placeItems: "center",
          color: "white",
        }}
      >
        <div
          ref={canvasHostRef}
          style={{
            position: "absolute",
            inset: 0,
            pointerEvents: "none",
          }}
        />
        {coverUrl ? (
          <img
            alt="avatar cover"
            src={coverUrl}
            style={{
              position: "absolute",
              inset: 0,
              width: "100%",
              height: "100%",
              objectFit: "cover",
              opacity: phase === "ready" ? 0.12 : 0.22,
              filter: "blur(6px)",
              transform: "scale(1.04)",
            }}
          />
        ) : null}
        {phase === "loading_mapping" ? (
          <div style={{ textAlign: "center", padding: 24 }}>
            <div style={{ fontWeight: 700, marginBottom: 8 }}>加载模型配置中…</div>
            <div style={{ opacity: 0.8, fontSize: 13 }}>
              渐进加载：封面/骨架占位 → mapping.json → 模型资源（后续接入）
            </div>
          </div>
        ) : phase === "error" ? (
          <div style={{ textAlign: "center", padding: 24 }}>
            <div style={{ fontWeight: 700, marginBottom: 8 }}>Live2D 配置加载失败</div>
            <div style={{ opacity: 0.8, fontSize: 13 }}>{error}</div>
          </div>
        ) : (
          // 占位渲染策略：
          // - 有 modelUrl：加载/切换期间展示“封面背景 + 加载提示”，避免闪烁/臭脸
          // - 无 modelUrl：展示封面（若有）或程序化占位
          // - 明确报错：展示封面（若有）或程序化占位
          modelUrl ? (
            !live2dReady ? (
              coverUrl ? (
                <CoverPlaceholder state={state} coverUrl={coverUrl} mode={live2dError ? "error" : "loading"} debug={!!debug} />
              ) : (
                // 无封面时：loading 阶段不渲染任何占位（避免刷新/切换时闪卡片），仅在 error 才提示
                live2dError ? <GradientPlaceholder state={state} mode="error" debug={!!debug} /> : null
              )
            ) : null
          ) : coverUrl ? (
            <CoverPlaceholder state={state} coverUrl={coverUrl} mode="idle" debug={!!debug} />
          ) : (
            <GradientPlaceholder state={state} mode="loading" debug={!!debug} />
          )
        )}

        {/* 即使不开 debug，也把“为什么没加载出真实 Live2D”显示出来（避免用户只能看到占位却不知道原因） */}
        {modelUrl && live2dError ? (
          <div
            style={{
              position: "absolute",
              left: 12,
              top: 12,
              right: 12,
              padding: "10px 12px",
              borderRadius: 12,
              background: "rgba(0,0,0,0.38)",
              border: "1px solid rgba(255,180,171,0.28)",
              color: "rgba(255,220,214,0.95)",
              fontSize: 12,
              pointerEvents: "none",
              backdropFilter: "blur(10px)",
              WebkitBackdropFilter: "blur(10px)",
            }}
          >
            <div style={{ fontWeight: 850, marginBottom: 2 }}>Live2D 加载失败（已回退演示形象）</div>
            <div style={{ opacity: 0.92, wordBreak: "break-word" }}>{live2dError}</div>
          </div>
        ) : null}

        {/* 有 modelUrl 但还没 ready 且没报错时：
            - debug 模式下显示加载提示（便于定位）
            - 非 debug 模式不显示任何提示框，避免“白框闪一下” */}
        {debug && modelUrl && !live2dReady && !live2dError ? (
          <div
            style={{
              position: "absolute",
              left: 12,
              top: 12,
              right: 12,
              padding: "10px 12px",
              borderRadius: 12,
              background: "rgba(0,0,0,0.28)",
              border: "1px solid rgba(255,255,255,0.14)",
              color: "rgba(255,255,255,0.92)",
              fontSize: 12,
              pointerEvents: "none",
              backdropFilter: "blur(10px)",
              WebkitBackdropFilter: "blur(10px)",
            }}
          >
            <div style={{ fontWeight: 850, marginBottom: 2 }}>Live2D 加载中…</div>
            <div style={{ opacity: 0.86, wordBreak: "break-word" }}>modelUrl: {modelUrl}</div>
          </div>
        ) : null}

        {debug && (
          <div
            style={{
              position: "absolute",
              left: 12,
              bottom: 12,
              right: 12,
              padding: 10,
              borderRadius: 12,
              background: "rgba(0,0,0,0.35)",
              border: "1px solid rgba(255,255,255,0.12)",
              fontSize: 12,
              color: "rgba(255,255,255,0.85)",
              pointerEvents: "none",
            }}
          >
            <div style={{ display: "flex", justifyContent: "space-between", gap: 10, flexWrap: "wrap" }}>
              <div>modelUrl: {modelUrl || "-"}</div>
              <div>mappingUrl: {mappingUrl || "-"}</div>
            </div>
            <div style={{ marginTop: 6, opacity: 0.88, display: "flex", gap: 10, flexWrap: "wrap" }}>
              <div>live2dReady: {String(live2dReady)}</div>
              <div>pixi: {pixiVer || "-"}</div>
              <div>cubismCore: {typeof window !== "undefined" && (window as any).Live2DCubismCore ? "ok" : "missing"}</div>
              <div>step: {live2dStep || "-"}</div>
            </div>
            <div style={{ marginTop: 6, opacity: 0.88, display: "flex", gap: 10, flexWrap: "wrap" }}>
              <div>mouthOpen(in): {typeof mouthOpen === "number" ? mouthOpen.toFixed(3) : "-"}</div>
              <div>targetMouth: {targetMouth.toFixed(3)}</div>
              <div>mouth(out): {driveSnap.mouth.toFixed(3)}</div>
              <div>coreSetter: {String(live2dDiagRef.current.hasCoreSetter)}</div>
              <div>setOk: {String(live2dDiagRef.current.lastSetOk)}</div>
            </div>
            <div style={{ marginTop: 6, opacity: 0.78, display: "flex", gap: 10, flexWrap: "wrap" }}>
              <div>mouthId: {paramCacheRef.current.mouthParam || "-"}</div>
              <div>formId: {paramCacheRef.current.mouthFormParam || "-"}</div>
              <div>eyeL: {paramCacheRef.current.eyeL || "-"}</div>
              <div>eyeR: {paramCacheRef.current.eyeR || "-"}</div>
            </div>
            {live2dDiagRef.current.lastErr ? (
              <div style={{ marginTop: 6, color: "#ffb4ab", wordBreak: "break-word" }}>
                set_err: {live2dDiagRef.current.lastErr}
              </div>
            ) : null}
            <div style={{ marginTop: 6, color: live2dError ? "#ffb4ab" : "rgba(255,255,255,0.75)" }}>
              live2d_error: {live2dError || "-"}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

function CoverPlaceholder(props: { state: StageState; coverUrl?: string; mode: "idle" | "loading" | "error"; debug: boolean }) {
  const { state, coverUrl, mode, debug } = props;
  const title = mode === "loading" ? "Live2D 加载中…" : mode === "error" ? "Live2D 加载失败（已回退封面）" : "未配置 Live2D（封面占位）";
  const sub = mode === "loading" ? "正在加载/切换形象，请稍等…" : mode === "error" ? "请检查 model_url / 资源可访问性" : "配置 model_url 后将渲染 Live2D。";
  return (
    <div style={{ textAlign: "center", padding: 22, userSelect: "none" }}>
      <div style={{ fontSize: 18, fontWeight: 950, marginBottom: 10, letterSpacing: 0.3 }}>数字人</div>
      <div style={{ opacity: 0.80, marginBottom: 14, fontSize: 12 }}>
        当前状态：<b>{state}</b>
        <span style={{ opacity: 0.75 }}> · 封面背景过渡</span>
      </div>

      <div style={{ width: 360, height: 420, margin: "0 auto", position: "relative" }}>
        <div
          style={{
            position: "absolute",
            inset: 0,
            borderRadius: 28,
            background:
              "radial-gradient(900px 420px at 50% 0%, rgba(158,202,255,0.18), rgba(255,255,255,0.02))",
            border: "1px solid rgba(255,255,255,0.12)",
            boxShadow: "inset 0 0 0 1px rgba(0,0,0,0.12)",
            overflow: "hidden",
          }}
        >
          {coverUrl ? (
            <img
              alt="avatar cover"
              src={coverUrl}
              style={{
                position: "absolute",
                inset: 0,
                width: "100%",
                height: "100%",
                objectFit: "cover",
                transform: "scale(1.02)",
                opacity: 0.98,
              }}
            />
          ) : null}
          <div
            style={{
              position: "absolute",
              inset: 0,
              background:
                "linear-gradient(180deg, rgba(11,16,32,0.15), rgba(11,16,32,0.45) 70%, rgba(11,16,32,0.65))",
            }}
          />
          {/* 非 debug 模式下，loading 阶段不展示提示框，避免切换时闪烁 */}
          {mode === "error" || mode === "idle" || debug ? (
            <div
              style={{
                position: "absolute",
                left: 16,
                right: 16,
                bottom: 14,
                padding: "10px 12px",
                borderRadius: 18,
                background: "rgba(0,0,0,0.22)",
                border: "1px solid rgba(255,255,255,0.12)",
                color: "rgba(255,255,255,0.92)",
                fontSize: 12,
                textAlign: "left",
                backdropFilter: "blur(10px)",
                WebkitBackdropFilter: "blur(10px)",
              }}
            >
              <div style={{ fontWeight: 950, marginBottom: 4 }}>{title}</div>
              <div style={{ opacity: 0.78 }}>{sub}</div>
            </div>
          ) : null}
        </div>
      </div>

      {debug ? (
        <pre
          style={{
            marginTop: 16,
            textAlign: "left",
            whiteSpace: "pre-wrap",
            wordBreak: "break-word",
            background: "rgba(0,0,0,0.35)",
            border: "1px solid rgba(255,255,255,0.12)",
            padding: 12,
            borderRadius: 12,
            fontSize: 12,
            maxWidth: 720,
            overflow: "auto",
          }}
        >
          {JSON.stringify({ coverUrl: coverUrl || null }, null, 2)}
        </pre>
      ) : null}
    </div>
  );
}

function GradientPlaceholder(props: { state: StageState; mode: "loading" | "error"; debug: boolean }) {
  const { state, mode, debug } = props;
  // 非 debug 模式下，loading 不显示任何提示框；error 才展示最小提示，避免用户无感知
  const showHint = debug || mode === "error";
  const title = mode === "loading" ? "Live2D 加载中…" : "Live2D 加载失败（无封面可回退）";
  const sub = mode === "loading" ? "正在加载/切换形象…" : "请配置 cover_url 或检查 model_url。";
  return (
    <div style={{ textAlign: "center", padding: 22, userSelect: "none" }}>
      <div style={{ fontSize: 18, fontWeight: 950, marginBottom: 10, letterSpacing: 0.3 }}>数字人</div>
      <div style={{ opacity: 0.80, marginBottom: 14, fontSize: 12 }}>
        当前状态：<b>{state}</b>
        <span style={{ opacity: 0.75 }}> · 渐变过渡</span>
      </div>

      <div style={{ width: 360, height: 420, margin: "0 auto", position: "relative" }}>
        <div
          style={{
            position: "absolute",
            inset: 0,
            borderRadius: 28,
            background:
              "radial-gradient(900px 420px at 50% 0%, rgba(158,202,255,0.18), rgba(255,255,255,0.02))",
            border: "1px solid rgba(255,255,255,0.12)",
            boxShadow: "inset 0 0 0 1px rgba(0,0,0,0.12)",
          }}
        />
        {showHint ? (
          <div
            style={{
              position: "absolute",
              left: 16,
              right: 16,
              bottom: 14,
              padding: "10px 12px",
              borderRadius: 18,
              background: "rgba(0,0,0,0.22)",
              border: "1px solid rgba(255,255,255,0.12)",
              color: "rgba(255,255,255,0.92)",
              fontSize: 12,
              textAlign: "left",
              backdropFilter: "blur(10px)",
              WebkitBackdropFilter: "blur(10px)",
            }}
          >
            <div style={{ fontWeight: 950, marginBottom: 4 }}>{title}</div>
            <div style={{ opacity: 0.78 }}>{sub}</div>
          </div>
        ) : null}
      </div>

      {debug ? (
        <pre
          style={{
            marginTop: 16,
            textAlign: "left",
            whiteSpace: "pre-wrap",
            wordBreak: "break-word",
            background: "rgba(0,0,0,0.35)",
            border: "1px solid rgba(255,255,255,0.12)",
            padding: 12,
            borderRadius: 12,
            fontSize: 12,
            maxWidth: 720,
            overflow: "auto",
          }}
        >
          {JSON.stringify({ mode }, null, 2)}
        </pre>
      ) : null}
    </div>
  );
}

