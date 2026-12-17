// 打包 exe 时由 scripts/build-exe.mjs 临时写入嵌入式前端资源；开发时为空对象。
// key 为 URL 路径（如 /index.html、/assets/index-xxxx.js），value.body 为 base64 内容。
export const EMBEDDED_WEB: Record<string, { type: string; body: string }> = {};
