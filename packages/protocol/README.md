## protocol（事件协议 v1）

用于前后端共享 WebSocket 事件协议、错误码与基础类型。

### 目标
- 固定一套 **v1 事件 envelope**（`type/conversation_id/turn_id/seq/payload`）
- 事件类型集中管理，避免前后端字符串散落
- 后续可生成 OpenAPI/JSONSchema 或用于校验

