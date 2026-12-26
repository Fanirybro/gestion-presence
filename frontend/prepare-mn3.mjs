import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";

const path = new URL("./public/models/anti-spoof-mn3.onnx", import.meta.url);
const url =
  "https://storage.openvinotoolkit.org/repositories/open_model_zoo/public/2022.1/anti-spoof-mn3/anti-spoof-mn3.onnx";
const expected =
  "6de4534964b723397b3e8c995cadcf43bc007cc2f9930b95ae25f76adccece5d1d4d058d0b15117b9e4a9f758424f92a";
const valid = (data) =>
  createHash("sha384").update(data).digest("hex") === expected;
if (!valid(await readFile(path).catch(() => ""))) {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(30000) });
    const data = Buffer.from(await res.arrayBuffer());
    if (!res.ok || !valid(data)) throw Error("Modèle MN3 invalide");
    await writeFile(path, data);
  } catch (err) {
    console.warn(
      "Test de vivacité indisponible. Relancer node prepare-mn3.mjs",
      err.message,
    );
  }
}
