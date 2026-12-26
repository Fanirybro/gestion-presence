import "./liveness-lab.css";
import { ScanFace, Camera, Square } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import * as face from "@vladmandic/face-api";
import * as ort from "onnxruntime-web/wasm";
import wasm from "../../../node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.wasm?url";
import mjs from "../../../node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.mjs?url";

ort.env.wasm.numThreads = 1;
ort.env.wasm.wasmPaths = {
  mjs: new URL(mjs, location.href).href,
  wasm: new URL(wasm, location.href).href,
};
const neutral = {
  label: "Présentez un seul visage",
  color: "#ffbb42",
  values: [] as number[],
  ready: false,
};

const models = [
  { name: "Anti-Spoof-MN3", file: "anti-spoof-mn3.onnx", zoom: 1 },
  { name: "MiniFASNetV2", file: "2.7_80x80_MiniFASNetV2.onnx", zoom: 2.7 },
  { name: "MiniFASNetV1SE", file: "4_0_0_80x80_MiniFASNetV1SE.onnx", zoom: 4 },
];
const green = "#22e88c",
  red = "#ff707e";
function tone(p: number) {
  return p >= 0.8 ? green : p <= 0.2 ? red : neutral.color;
}
const mean = [151.2405, 119.595, 107.8395],
  scale = [63.0105, 56.457, 55.0035];

async function evaluate(
  session: ort.InferenceSession,
  frame: HTMLCanvasElement,
  small: CanvasRenderingContext2D,
  [x, y, w, h]: number[],
  zoom: number,
) {
  const mini = zoom !== 1,
    size = mini ? 80 : 128,
    plane = size * size;
  // Expand around the detected face and shift the crop back inside the frame.
  const factor = Math.min(zoom, frame.width / w, frame.height / h);
  const cw = w * factor,
    ch = h * factor;
  const left = Math.max(0, Math.min(frame.width - cw, x + (w - cw) / 2));
  const top = Math.max(0, Math.min(frame.height - ch, y + (h - ch) / 2));
  small.drawImage(frame, left, top, cw, ch, 0, 0, size, size);
  const pixels = small.getImageData(0, 0, size, size).data;
  const data = new Float32Array(plane * 3);
  // MiniFASNet expects raw BGR, MN3 expects normalized RGB.
  for (let c = 0; c < 3; c++)
    for (let i = 0; i < plane; i++)
      data[c * plane + i] = mini
        ? pixels[4 * i + 2 - c]
        : (pixels[4 * i + c] - mean[c]) / scale[c];
  const out = await session.run({
    [session.inputNames[0]]: new ort.Tensor("float32", data, [
      1,
      3,
      size,
      size,
    ]),
  });
  const values = out[session.outputNames[0]].data as Float32Array;
  if (values.length !== (mini ? 3 : 2) || !values.every(Number.isFinite))
    throw Error("Sortie invalide");
  // MN3 returns probabilities. MiniFASNet returns logits with live at index 1.
  if (!mini) {
    if (values[0] < 0 || values[0] > 1) throw Error("Score MN3 invalide");
    return values[0];
  }
  const max = Math.max(...values);
  const exp = Array.from(values, (n) => Math.exp(n - max));
  return exp[1] / (exp[0] + exp[1] + exp[2]);
}

export default function LivenessLab() {
  const video = useRef<HTMLVideoElement>(null);
  const overlay = useRef<HTMLCanvasElement>(null);
  const [active, start] = useState(false);
  const [result, show] = useState({ ...neutral, label: "Caméra arrêtée" });
  useEffect(() => {
    if (!active) return;
    const v = video.current!,
      canvas = overlay.current!,
      pen = canvas.getContext("2d")!;
    let stopped = false,
      sessions: ort.InferenceSession[] = [],
      stream: MediaStream | undefined;
    const frame = document.createElement("canvas"),
      crop = document.createElement("canvas");
    crop.width = crop.height = 128;
    const ctx = frame.getContext("2d")!,
      small = crop.getContext("2d", { willReadFrequently: true })!;
    const halt = () => {
      start(false);
      show({ ...neutral, label: "Caméra arrêtée" });
    };
    const hidden = () => {
      if (document.hidden) halt();
    };
    document.addEventListener("visibilitychange", hidden);
    async function run() {
      let error =
        "Modèle indisponible. Vérifiez le chargement de MN3 et du détecteur.";
      try {
        show({ ...neutral, label: "Chargement des modèles…" });
        if (!face.nets.tinyFaceDetector.isLoaded)
          await face.nets.tinyFaceDetector.loadFromUri("/models/face-api");
        if (stopped) return;

        for (const model of models) {
          error = "Impossible de charger " + model.name;
          show({ ...neutral, label: "Chargement de " + model.name + "…" });
          sessions.push(
            await ort.InferenceSession.create("/models/" + model.file, {
              executionProviders: ["wasm"],
            }),
          );
          if (stopped) return;
        }
        error =
          "Caméra inaccessible. Vérifiez les autorisations et la connexion HTTPS.";
        show({ ...neutral, label: "Ouverture de la caméra…" });
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: "user", width: { ideal: 640 } },
          audio: false,
        });
        if (stopped) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        stream.getVideoTracks()[0].onended = halt;
        v.srcObject = stream;
        await v.play();
        error = "Analyse interrompue. Relancez le test.";
        const options = new face.TinyFaceDetectorOptions({
          inputSize: 320,
          scoreThreshold: 0.45,
        });
        let last: number[] | undefined;
        let scores: number[][] = [];
        while (!stopped) {
          const w = v.videoWidth,
            h = v.videoHeight;
          if (w !== frame.width || h !== frame.height) {
            scores = [];
            last = undefined;
            frame.width = canvas.width = w;
            frame.height = canvas.height = h;
          }
          ctx.drawImage(v, 0, 0, w, h);
          const faces = await face.detectAllFaces(frame, options);
          if (stopped) return;
          let state = { ...neutral };
          let rect: number[] | undefined;
          if (faces.length === 1) {
            const b = faces[0].box;
            const x = Math.max(0, b.x),
              y = Math.max(0, b.y),
              width = Math.min(w, b.right) - x,
              height = Math.min(h, b.bottom) - y;
            rect = [x, y, width, height];
            if (
              !last ||
              Math.hypot(x - last[0], y - last[1]) > width * 0.35 ||
              Math.abs(width - last[2]) > width * 0.25
            )
              scores = [];
            if (Math.min(width, height) < 90) {
              scores = [];
              state.label = "Rapprochez-vous";
            } else {
              const sample: number[] = [];
              for (const [i, model] of models.entries()) {
                sample.push(
                  await evaluate(sessions[i], frame, small, rect, model.zoom),
                );
                if (stopped) return;
              }
              scores.push(sample);
              if (scores.length > 3) scores.shift();
              state.values = models.map(
                (_, i) =>
                  scores.reduce((sum, row) => sum + row[i], 0) / scores.length,
              );
              state.ready = scores.length === 3;
              state.label = "Analyse en cours";
              if (state.ready) {
                const colors = state.values.map(tone);
                state.label = "Résultat incertain";
                if (colors.every((c) => c === green)) {
                  state.color = green;
                  state.label = "Visage réel probable";
                } else if (colors.every((c) => c === red)) {
                  state.color = red;
                  state.label = "Reproduction suspectée";
                } else if (colors.includes(green) && colors.includes(red))
                  state.label = "Modèles en désaccord";
              }
            }
          } else {
            scores = [];
            state.label = faces.length
              ? "Plusieurs visages détectés"
              : "Aucun visage détecté";
          }
          last = rect;
          pen.clearRect(0, 0, w, h);
          if (rect) {
            const [x, y, bw, bh] = rect;
            pen.lineWidth = 4;
            pen.strokeStyle = state.color;
            pen.strokeRect(x, y, bw, bh);
          }
          show(state);
          await new Promise<void>((resolve) => {
            window.setTimeout(resolve, 70);
          });
        }
      } catch (e) {
        if (!stopped) {
          console.error(e);
          start(false);
          show({ ...neutral, label: error });
        }
      } finally {
        await Promise.allSettled(sessions.map((session) => session.release()));
      }
    }
    void run();
    return () => {
      stopped = true;
      document.removeEventListener("visibilitychange", hidden);
      stream?.getTracks().forEach((t) => t.stop());
      v.srcObject = null;
      pen.clearRect(0, 0, canvas.width, canvas.height);
      // Let the pending delay settle so the loop releases its session.
    };
  }, [active]);
  return (
    <section className="mn3-lab">
      <div className="mn3-stage">
        <video ref={video} muted playsInline />
        <canvas ref={overlay} aria-hidden="true" />
        {!active && <ScanFace size={76} strokeWidth={1.2} aria-hidden="true" />}
      </div>
      <div className="mn3-controls">
        <h1>Test de vivacité faciale</h1>
        <div className="mn3-result">
          <strong role="status" style={{ color: result.color }}>
            {result.label}
          </strong>

          {models.map(({ name }, i) => {
            const p = result.values[i];
            const color = result.ready ? tone(p) : neutral.color;
            return (
              <div className="lab-score" key={name}>
                <span>{name}</span>
                <div aria-hidden="true">
                  <i
                    style={{ width: (p ?? 0) * 100 + "%", background: color }}
                  />
                </div>
                <output aria-label={name} aria-live="off" style={{ color }}>
                  {p === undefined
                    ? "—"
                    : (p * 100).toFixed(1).replace(".", ",") + " %"}
                </output>
              </div>
            );
          })}
        </div>
        <button
          type="button"
          onClick={() => {
            if (active) show({ ...neutral, label: "Caméra arrêtée" });
            start(!active);
          }}
        >
          {active ? <Square size={18} /> : <Camera size={20} />}
          {active ? "Arrêter la caméra" : "Démarrer le test"}
        </button>
      </div>
      <div className="mn3-help">
        <p>
          Chaque score de vivacité porte sur les trois mêmes images. Le cadre
          devient vert si les trois scores atteignent 80 %, rouge si tous sont à
          20 % ou moins. Sinon, il reste orange. Ces seuils sont expérimentaux.
        </p>
        <p>
          Les trois modèles analysent les images sur cet appareil. Aucune image
          transmise ou enregistrée. Aucun pointage.
        </p>
      </div>
    </section>
  );
}
