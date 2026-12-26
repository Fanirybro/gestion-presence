import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";

const models = [
  [
    "anti-spoof-mn3.onnx",
    "https://storage.openvinotoolkit.org/repositories/open_model_zoo/public/2022.1/anti-spoof-mn3/anti-spoof-mn3.onnx",
    "6de4534964b723397b3e8c995cadcf43bc007cc2f9930b95ae25f76adccece5d1d4d058d0b15117b9e4a9f758424f92a",
  ],
  [
    "2.7_80x80_MiniFASNetV2.onnx",
    "https://raw.githubusercontent.com/QingHeYang/Silent-Face-Anti-Spoofing-onnx/584d4421d7ac42c59e640796f46e886b0095367a/onnx/2.7_80x80_MiniFASNetV2.onnx",
    "c09e751deb1e37ddd195122487560a2111a976cd2a86e2e2316f4c92295ae5ef1f9debf586be78a6e015f45b985a28d8",
  ],
  [
    "4_0_0_80x80_MiniFASNetV1SE.onnx",
    "https://raw.githubusercontent.com/QingHeYang/Silent-Face-Anti-Spoofing-onnx/584d4421d7ac42c59e640796f46e886b0095367a/onnx/4_0_0_80x80_MiniFASNetV1SE.onnx",
    "937b39b30112fa42e31b4a4eef2a4ba7888f76cbafc2478d686bda2b45e51f33becdf015db5a851b20b4d2a67a7344f6",
  ],
];
await Promise.all(
  models.map(async ([file, url, expected]) => {
    const path = new URL("./public/models/" + file, import.meta.url);
    const valid = (data) =>
      createHash("sha384").update(data).digest("hex") === expected;
    if (valid(await readFile(path).catch(() => ""))) return;
    const res = await fetch(url, { signal: AbortSignal.timeout(60000) });
    const data = Buffer.from(await res.arrayBuffer());
    if (!res.ok || !valid(data))
      throw Error("Téléchargement ou intégrité incorrecte : " + file);
    await writeFile(path, data);
  }),
);
