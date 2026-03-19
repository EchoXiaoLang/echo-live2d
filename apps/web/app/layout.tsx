import Script from "next/script";

export const metadata = {
  title: "shuziren",
  description: "数字人 Web 应用",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="zh-CN">
      <body style={{ margin: 0, fontFamily: "system-ui, -apple-system, Segoe UI, Roboto, Arial" }}>
        {/* Live2D Cubism Core（加载 Cubism4 模型必需）。用于开箱演示；生产建议改为自托管并遵循 Live2D 许可。 */}
        <Script
          src="https://cubism.live2d.com/sdk-web/cubismcore/live2dcubismcore.min.js"
          strategy="beforeInteractive"
        />
        {children}
      </body>
    </html>
  );
}

