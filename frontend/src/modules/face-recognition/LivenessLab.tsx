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
  score: "",
};
const size = 128,
  plane = size * size;
const mean = [151.2405, 119.595, 107.8395],
  scale = [63.0105, 56.457, 55.0035];

// Original ONNX model expects normalized RGB in NCHW order.
function tensor(pixels: Uint8ClampedArray) {
  const data = new Float32Array(plane * 3);
  for (let c = 0; c < 3; c++)
    for (let i = 0; i < plane; i++)
      data[c * plane + i] = (pixels[4 * i + c] - mean[c]) / scale[c];
  return new ort.Tensor("float32", data, [1, 3, size, size]);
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
      session: ort.InferenceSession | undefined,
      stream: MediaStream | undefined;
    const frame = document.createElement("canvas"),
      crop = document.createElement("canvas");
    crop.width = crop.height = size;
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
        session = await ort.InferenceSession.create(
          "/models/anti-spoof-mn3.onnx",
          { executionProviders: ["wasm"] },
        );
        if (stopped) return;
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
        let scores: number[] = [];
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
              small.drawImage(frame, x, y, width, height, 0, 0, size, size);
              const out = await session.run({
                [session.inputNames[0]]: tensor(
                  small.getImageData(0, 0, size, size).data,
                ),
              });
              if (stopped) return;
              const p = Number(out[session.outputNames[0]].data[0]);
              if (!(p >= 0 && p <= 1)) throw Error("Score invalide");
              scores.push(p);
              if (scores.length > 3) scores.shift();
              const avg = scores.reduce((a, b) => a + b, 0) / scores.length;
              state.score = (avg * 100).toFixed(1) + " %";
              state.label = "Analyse en cours";
              if (scores.length === 3) {
                state.label = "Résultat incertain";
                if (avg >= 0.8) {
                  state.color = "#22e88c";
                  state.label = "Visage réel probable";
                }
                if (avg <= 0.2) {
                  state.color = "#ff4759";
                  state.label = "Reproduction suspectée";
                }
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
        await session?.release();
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
          {result.score && <span>Score de vivacité · {result.score}</span>}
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
          Le score est calculé sur trois images. Le cadre passe au vert à partir
          de 80 % et au rouge jusqu’à 20 %. En orange, le résultat reste
          incertain.
        </p>
        <p>
          Anti-Spoof-MN3 analyse les images sur cet appareil. Aucune image
          transmise ou enregistrée. Aucun pointage.
        </p>
      </div>
    </section>
  );
}
