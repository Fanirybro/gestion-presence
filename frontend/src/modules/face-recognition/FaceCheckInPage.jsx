import React, { useState, useEffect, useRef, useCallback } from "react";
import faceApi from "./faceApi";
import {
  loadFaceDetectionModels,
  detectSingleFace,
  checkFaceAlignment,
} from "./faceDetector";
import { Heading } from "../../components/ui";
import {
  Camera,
  CameraOff,
  Sparkles,
  RefreshCw,
  ScanLine,
  CheckCircle2,
  Clock,
  User,
  AlertTriangle,
  X,
  LoaderCircle,
  ArrowLeft,
  ArrowRight,
} from "lucide-react";
import { useKioskMode, KioskSwitch, KioskExitModal, KioskClock } from "../../components/kiosk";
import "./face-recognition.css";

// Petit bip audio via Web Audio API (aucun fichier externe requis)
const playBeep = (freq = 600, duration = 0.1) => {
  try {
    const AudioContextClass = window.AudioContext || window.webkitAudioContext;
    if (!AudioContextClass) return;
    const ctx = new AudioContextClass();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.frequency.value = freq;
    gain.gain.setValueAtTime(0.12, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + duration);
    osc.start();
    osc.stop(ctx.currentTime + duration);
  } catch {
    // Audio non critique
  }
};

// The preview is mirrored, so anatomical left also appears on screen-left.
// A single movement from front to three-quarter view demonstrates the gesture, then holds.
function HeadTurnCue({ turnLeft }) {
  const Arrow = turnLeft ? ArrowLeft : ArrowRight;
  return (
    <div className={`face-turn-cue ${turnLeft ? "left" : "right"}`} aria-hidden="true">
      <svg className="face-turn-demo" viewBox="0 0 88 88" fill="none"
        stroke="currentColor" strokeWidth="3.3" strokeLinecap="round" strokeLinejoin="round">
        <g className="face-turn-front">
          <path d="M30 68c-10 3-15 8-17 15M58 68c10 3 15 8 17 15M32 63v9m24-9v9" />
          <path d="M44 10C28 10 21 22 21 37v7c0 16 10 27 23 27s23-11 23-27v-7C67 22 60 10 44 10Z" />
          <path d="M32 35h3m18 0h3M44 39l-3 9h5M37 57c4 2 10 2 14 0" />
        </g>
        <g transform={turnLeft ? undefined : "translate(88 0) scale(-1 1)"}>
          <g className="face-turn-profile">
            <path d="M29 66v7m24-10v10M29 73c-9 2-15 6-17 10m41-10c12 1 20 6 23 10" />
            <path d="M45 10C29 10 20 22 20 39l-1 7 3 10c4 11 14 16 22 14 12-3 21-11 25-26 1-3 1-8 0-12C66 18 57 10 45 10Z" />
            <path d="M25 36h3m12 0h5M32 39l-5 10h6m-4 9c6 2 11 1 15-1M60 38c6-5 9 3 5 9l-4 5" />
          </g>
        </g>
      </svg>
      <Arrow className="face-turn-arrow" strokeWidth={3.4} />
    </div>
  );
}

export default function FaceCheckInPage() {
  const {
    isKiosk,
    showExitModal,
    exitError,
    isVerifying,
    toggleKiosk,
    cancelExit,
    confirmExitWithPassword,
  } = useKioskMode();

  const videoRef = useRef(null);
  const canvasRef = useRef(null);
  const streamRef = useRef(null);

  const [cameraActive, setCameraActive] = useState(false);
  const [cameraError, setCameraError] = useState(null);
  const [isProcessing, setIsProcessing] = useState(false);
  const [healthStatus, setHealthStatus] = useState(null);

  const [countdown, setCountdown] = useState(null);
  const [captureStep, setCaptureStep] = useState(null);
  const [faceAlignment, setFaceAlignment] = useState({
    isCentered: false,
    reason: "no_face",
    message: "Placez votre visage dans le repère circulaire",
  });

  // Modal de résultat directement dans le cadre caméra
  const [cameraModal, setCameraModal] = useState(null); // { status: 'success' | 'error', title, message, agent, type, confidence }
  const [resultCooldown, setResultCooldown] = useState(null); // 5s pour succès, 3s pour erreur

  const [attendances, setAttendances] = useState([]);
  const attemptInProgress = useRef(false);

  // initialisation caméra
  const startCamera = async () => {
    setCameraError(null);
    try {
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((t) => t.stop());
      }
      const stream = await navigator.mediaDevices.getUserMedia({
        video: {
          width: { ideal: 640 },
          height: { ideal: 480 },
          facingMode: "user",
        },
        audio: false,
      });
      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
      }
      setCameraActive(true);
    } catch (err) {
      console.error("Erreur accès webcam:", err);
      setCameraError(
        "Accès à la caméra refusé ou périphérique non disponible. Veuillez autoriser l'accès."
      );
      setCameraActive(false);
    }
  };

  const stopCamera = () => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }
    setCameraActive(false);
  };

  // statut service et historique récent
  const fetchHealthAndHistory = async () => {
    try {
      const health = await faceApi.checkHealth();
      setHealthStatus(health);
    } catch {
      setHealthStatus({
        status: "DEGRADED",
        pythonService: { online: false },
      });
    }

    try {
      const history = await faceApi.getRecentAttendances(20);
      setAttendances(history || []);
    } catch (err) {
      console.warn("Échec récupération historique pointages:", err);
    }
  };

  useEffect(() => {
    void startCamera();
    void fetchHealthAndHistory();

    loadFaceDetectionModels().catch((err) => {
      console.warn("Modèle face-api non disponible immédiatement:", err);
    });

    const interval = setInterval(fetchHealthAndHistory, 30000);
    return () => {
      clearInterval(interval);
      stopCamera();
    };
  }, []);

  // Décompte de temporisation post-pointage
  useEffect(() => {
    if (resultCooldown === null) return;
    if (resultCooldown <= 0) {
      setResultCooldown(null);
      setCameraModal(null);
      setFaceAlignment({
        isCentered: false,
        reason: "no_face",
        message: "Placez votre visage dans le repère circulaire",
      });
      return;
    }
    const timer = setTimeout(() => {
      setResultCooldown((prev) => (prev !== null ? prev - 1 : null));
    }, 1000);
    return () => clearTimeout(timer);
  }, [resultCooldown]);

  const dismissModal = () => {
    setResultCooldown(null);
    setCameraModal(null);
    setFaceAlignment({
      isCentered: false,
      reason: "no_face",
      message: "Placez votre visage dans le repère circulaire",
    });
  };

  // traitement du pointage
  const performCheckIn = useCallback(async () => {
    const video = videoRef.current;
    const stream = streamRef.current;
    const canvas = canvasRef.current;
    if (attemptInProgress.current || !video || !stream || !canvas || video.readyState < 2) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    attemptInProgress.current = true;
    setCountdown(null);
    setIsProcessing(true);
    setCaptureStep({ phase: "prepare" });
    canvas.width = Math.min(video.videoWidth, 640);
    canvas.height = Math.round(video.videoHeight * canvas.width / video.videoWidth);
    const cameraStillActive = () => streamRef.current === stream && video.readyState >= 2;
    const capture = () => {
      ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
      return canvas.toDataURL("image/jpeg", 0.8);
    };

    try {
      if (!cameraStillActive()) return;
      const detection = await detectSingleFace(video);
      if (!cameraStillActive() || document.hidden || !detection ||
          !checkFaceAlignment(detection, video).isCentered) return;
      // The frontal capture is the ONLY image sent for SFace identification.
      const frontalImage = capture();
      playBeep(700);
      // Send only a commitment to the image, not the biometric data.
      const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(frontalImage));
      const imageDigest = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
      let res = await faceApi.startChallenge(imageDigest);
      if (!cameraStillActive() || document.hidden) return;

      if (res.challengeRequired) {
        const { direction, challengeToken } = res;
        if (!challengeToken || !["left", "right"].includes(direction)) {
          throw new Error("Challenge biométrique indisponible.");
        }
        // Capture the neutral starting frame BEFORE revealing the direction.
        const frames = [capture()];
        setCaptureStep({ phase: "rotate", direction, progress: 0 });
        playBeep(620);
        for (let i = 1; i < 12; i++) {
          await new Promise(resolve => setTimeout(resolve, 250));
          if (!cameraStillActive() || document.hidden) return;
          frames.push(capture());
          setCaptureStep({ phase: "rotate", direction, progress: i / 11 });
        }
        setCaptureStep({ phase: "verify" });
        res = await faceApi.checkIn(challengeToken, frontalImage, frames);
      }
      if (!cameraStillActive() || document.hidden) return;

      const isRejected = res.rejected === true;
      const isSuccess = (res.match === true || res.status === "MATCH_FOUND") && !isRejected;
      const agent = res.personnel || res.agent;
      const attendanceType = res.type || res.attendance_type;

      if (isRejected && agent) {
        playBeep(480, 0.25);
        setCameraModal({
          status: "warning",
          title: "Heure limite dépassée !",
          agent: agent,
          type: "REJECTED",
          confidence: res.confidence,
          message:
            res.message ||
            "Heure limite de retard dépassée. Pointage non validé.",
        });
        setResultCooldown(5);
        void fetchHealthAndHistory();
      } else if (isSuccess && agent) {
        playBeep(880, 0.25);
        setCameraModal({
          status: "success",
          title: res.alreadyProcessed ? "Pointage déjà enregistré" : "Pointage Confirmé !",
          agent: agent,
          type: attendanceType,
          confidence: res.confidence,
          message:
            res.message ||
            (attendanceType === "ARRIVAL"
              ? "Bienvenue ! Votre arrivée a été enregistrée avec succès."
              : "Au revoir ! Votre départ a été enregistré avec succès."),
        });
        setResultCooldown(5);
        void fetchHealthAndHistory();
      } else {
        playBeep(300, 0.3);
        setCameraModal({
          status: "error",
          title: res.livenessRejected ? "Pointage refusé" : "Visage non reconnu",
          agent: null,
          message:
            res.message ||
            (res.livenessRejected
              ? "Vérification impossible. Regardez la caméra et réessayez."
              : "Aucun profil reconnu. Vérifiez votre enrôlement auprès du responsable."),
        });
        setResultCooldown(res.livenessRejected ? 6 : 4);
      }
    } catch (err) {
      if (!cameraStillActive()) return;
      playBeep(250, 0.35);
      setCameraModal({
        status: "error",
        title: err.response?.status === 409 ? "Pointage refusé" : "Erreur de pointage",
        agent: null,
        message: err.response?.data?.message || err.message || "Erreur de communication avec le serveur.",
      });
      setResultCooldown(4);
    } finally {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      attemptInProgress.current = false;
      setCaptureStep(null);
      setIsProcessing(false);
    }
  }, []);

  // détection continue du visage
  useEffect(() => {
    if (!cameraActive || cameraModal !== null || isProcessing) return;

    let isMounted = true;
    let isDetecting = false;
    let centeredSince = null;
    let lastCheck = null;
    const reset = () => {
      centeredSince = lastCheck = null;
      setCountdown(null);
    };
    document.addEventListener("visibilitychange", reset);

    const interval = setInterval(async () => {
      if (isDetecting) return;
      if (document.hidden || !videoRef.current || videoRef.current.readyState < 2) {
        reset();
        return;
      }
      isDetecting = true;

      try {
        const detection = await detectSingleFace(videoRef.current);
        if (!isMounted) return;

        if (!detection || document.hidden) {
          reset();
          setFaceAlignment({
            isCentered: false,
            reason: "no_face",
            message: "Placez votre visage dans le repère circulaire",
          });
        } else {
          const alignment = checkFaceAlignment(detection, videoRef.current);
          setFaceAlignment(alignment);

          if (!alignment.isCentered) {
            reset();
            return;
          }
          const now = performance.now();
          if (lastCheck === null || now - lastCheck > 1500) centeredSince = now;
          lastCheck = now;
          const remaining = Math.ceil((3000 - (now - centeredSince)) / 1000);
          if (remaining > 0) setCountdown(remaining);
          else {
            reset();
            void performCheckIn();
          }
        }
      } catch {
        if (isMounted) reset();
      } finally {
        isDetecting = false;
      }
    }, 250);

    return () => {
      isMounted = false;
      document.removeEventListener("visibilitychange", reset);
      clearInterval(interval);
    };
  }, [cameraActive, cameraModal, isProcessing, performCheckIn]);

  const reticleClass = `face-reticle ${
    faceAlignment.isCentered ? "aligned" : faceAlignment.reason === "no_face" ? "" : "warning"
  }`;

  const verifying = captureStep?.phase === "verify";
  const rotating = captureStep?.phase === "rotate";
  const turnLeft = captureStep?.direction === "left";
  const hidePreview = verifying || cameraModal !== null;
  const cameraStatus = verifying ? "Identification et vérification du mouvement…"
    : rotating ? `Tournez légèrement à ${turnLeft ? "gauche" : "droite"} et maintenez`
    : countdown !== null ? "Gardez le visage centré"
    : captureStep?.phase === "prepare" ? "Regardez de face"
    : faceAlignment.message;

  return (
    <>
      <Heading
        title={isKiosk ? "Borne de Pointage Facial" : "Pointage facial"}
        subtitle={isKiosk ? "Positionnez votre visage face à la caméra" : "Arrivées et départs par caméra"}
      >
        <KioskSwitch isKiosk={isKiosk} onToggle={toggleKiosk} />

        {!isKiosk && (
          <>
            <div
              className={`face-status-pill ${
                healthStatus?.pythonService?.deferredChallengeReady ? "online" : "offline"
              }`}
              title={
                healthStatus?.pythonService?.online
                  ? healthStatus.pythonService.deferredChallengeReady ? "MediaPipe Face Landmarker" : "Serveur biométrique à mettre à jour"
                  : "Service injoignable"
              }
            >
              <span className="dot" />
              <span>
                {healthStatus?.pythonService?.deferredChallengeReady ? "Service actif" : healthStatus?.pythonService?.online ? "Mise à jour requise" : "Hors ligne"}
              </span>
            </div>

          </>
        )}
      </Heading>

      {isKiosk && <KioskClock />}

      <div className="face-page-layout">
        {/* Colonne Gauche : Caméra et Actions */}
        <div style={{ display: "flex", flexDirection: "column", gap: "16px" }}>
          <div className="face-card">
            <div className="section-heading">
              <h2>
                <ScanLine size={18} />
                <span>Caméra biométrique</span>
              </h2>
              <span className={`badge ${cameraActive ? "present" : ""}`}>
                {cameraActive ? "Caméra active" : "Caméra arrêtée"}
              </span>
            </div>

            <div className="face-camera-container">
              <div className="face-camera-viewport">
                <video ref={videoRef} autoPlay playsInline muted style={{ visibility: hidePreview ? "hidden" : "visible" }} />
                <canvas ref={canvasRef} style={{ display: "none" }} />

                {!hidePreview && (
                  <>
                    <div className={rotating ? "face-reticle turning" : reticleClass} />
                    {rotating && <HeadTurnCue turnLeft={turnLeft} />}
                    {countdown !== null && (
                      <div className="face-countdown" role="timer" aria-live="polite">
                        {countdown}
                      </div>
                    )}
                    <div className="face-camera-prompt">
                      <span role="status" className={`face-camera-prompt-label ${rotating ? "face-rotation-prompt" : ""}`}>
                        {cameraStatus}
                      </span>
                      {rotating && (
                        <div className="face-rotation-progress" role="progressbar" aria-label="Progression de la capture de rotation"
                          aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(captureStep.progress * 100)}>
                          <div style={{ width: `${captureStep.progress * 100}%` }} />
                        </div>
                      )}
                    </div>
                  </>
                )}
                {verifying && (
                  <div className="face-verifying" role="status">
                    <LoaderCircle size={42} aria-hidden="true" />
                    <strong>Vérification en cours…</strong>
                    <span>Identification du visage et contrôle de vivacité</span>
                  </div>
                )}

                {/* MODAL DE RÉSULTAT DIRECTEMENT DANS LA CAMÉRA */}
                {cameraModal !== null && (
                  <div className="kiosk-camera-modal">
                    <div className={`kiosk-modal-icon ${cameraModal.status}`}>
                      {cameraModal.status === "success" ? (
                        "✓"
                      ) : cameraModal.status === "warning" ? (
                        <AlertTriangle size={32} />
                      ) : (
                        "✕"
                      )}
                    </div>

                    <h3
                      className="kiosk-modal-title"
                      style={
                        cameraModal.status === "warning"
                          ? { color: "#b45309" }
                          : cameraModal.status === "error"
                          ? { color: "#dc2626" }
                          : {}
                      }
                    >
                      {cameraModal.title}
                    </h3>

                    {cameraModal.agent && (
                      <>
                        <span
                          className={`kiosk-modal-type-tag ${
                            cameraModal.status === "warning"
                              ? "warning"
                              : cameraModal.type === "ARRIVAL"
                              ? "arrival"
                              : "departure"
                          }`}
                        >
                          {cameraModal.status === "warning"
                            ? "Pointage non autorisé"
                            : cameraModal.type === "ARRIVAL"
                            ? "Pointage : ARRIVÉE"
                            : "Pointage : DÉPART"}
                        </span>

                        <p className="kiosk-modal-name">
                          {cameraModal.agent.prenom} {cameraModal.agent.nom}
                        </p>

                        <p className="kiosk-modal-dept">
                          {cameraModal.agent.poste || "Agent"}{" "}
                          {cameraModal.agent.departement_nom
                            ? `• ${cameraModal.agent.departement_nom}`
                            : ""}
                        </p>
                      </>
                    )}

                    <p
                      className="kiosk-modal-desc"
                      style={
                        cameraModal.status === "warning"
                          ? { color: "#92400e", fontWeight: 500 }
                          : {}
                      }
                    >
                      {cameraModal.message}
                    </p>

                    {resultCooldown !== null && (
                      <div className="kiosk-cooldown-timer">
                        <span>Prochain scan dans {resultCooldown}s...</span>
                      </div>
                    )}

                    <button
                      type="button"
                      onClick={dismissModal}
                      className="button primary"
                      style={
                        cameraModal.status === "warning"
                          ? { background: "#d97706", borderColor: "#b45309" }
                          : {}
                      }
                    >
                      {cameraModal.status === "success"
                        ? "Agent suivant"
                        : cameraModal.status === "warning"
                        ? "Compris"
                        : "Réessayer"}
                    </button>
                  </div>
                )}

                {cameraError && (
                  <div
                    style={{
                      position: "absolute",
                      inset: 0,
                      background: "rgba(15, 23, 42, 0.92)",
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "center",
                      padding: "24px",
                      textAlign: "center",
                      color: "#f87171",
                      zIndex: 40,
                    }}
                  >
                    <div>
                      <AlertTriangle
                        size={36}
                        style={{ margin: "0 auto 12px", display: "block" }}
                      />
                      <p style={{ fontSize: "14px", marginBottom: "16px" }}>
                        {cameraError}
                      </p>
                      <button
                        type="button"
                        className="button primary"
                        onClick={startCamera}
                      >
                        Réactiver la caméra
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </div>

            {/* Barre de statut sous la caméra */}
            <div className="face-camera-controls">
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  gap: "8px",
                  width: "100%",
                  padding: "10px 16px",
                  background: isProcessing ? "#e8f5ed" : "#f8faf9",
                  borderRadius: "10px",
                  border: `1px solid ${isProcessing ? "#96dfb2" : "#e0e7e4"}`,
                  color: isProcessing ? "#163d32" : "#536b61",
                  fontSize: "13px",
                  fontWeight: 600,
                  textAlign: "center",
                }}
              >
                <Sparkles size={16} color={isProcessing ? "#1e6b52" : "#7d8b84"} />
                <span>
                  {isProcessing
                    ? cameraStatus
                    : "Positionnez votre visage pour pointer automatiquement"}
                </span>
              </div>
            </div>
          </div>

          {/* Feedback sous la caméra */}
          {!isProcessing && (
            <div className={`face-feedback-card ${cameraModal?.status || "idle"}`}>
              <div className="avatar-icon">
                {cameraModal?.status === "success" ? (
                  <CheckCircle2 size={20} />
                ) : cameraModal?.status === "warning" ? (
                  <AlertTriangle size={20} />
                ) : cameraModal?.status === "error" ? (
                  <AlertTriangle size={20} />
                ) : (
                  <User size={20} />
                )}
              </div>
              <div className="face-feedback-text">
                {cameraModal?.status === "warning" && cameraModal.agent ? (
                  <>
                    <h3 style={{ color: "#b45309" }}>
                      {cameraModal.agent.prenom} {cameraModal.agent.nom}
                    </h3>
                    <p>{cameraModal.message}</p>
                  </>
                ) : cameraModal?.status === "success" && cameraModal.agent ? (
                  <>
                    <h3>
                      {cameraModal.agent.prenom} {cameraModal.agent.nom}
                    </h3>
                    <p>
                      {cameraModal.type === "ARRIVAL"
                        ? "Arrivée confirmée"
                        : "Départ confirmé"}
                      {cameraModal.confidence
                        ? ` (Confiance: ${Math.round(
                            cameraModal.confidence * 100
                          )}%)`
                        : ""}
                    </p>
                  </>
                ) : cameraModal?.status === "error" ? (
                  <>
                    <h3>{cameraModal.title}</h3>
                    <p>{cameraModal.message}</p>
                  </>
                ) : (
                  <>
                    <h3>En attente d'un visage...</h3>
                    <p>
                      Placez votre visage dans le repère pour déclencher le
                      pointage automatique.
                    </p>
                  </>
                )}
              </div>
            </div>
          )}
        </div>

        {/* Colonne Droite : Derniers Pointages (masquée en Mode Borne pour confidentialité) */}
        {!isKiosk && (
          <div className="face-side-panel">
            <div className="face-card">
              <div className="section-heading">
                <h2>
                  <Clock size={16} />
                  <span>Derniers pointages</span>
                </h2>
                <button
                  type="button"
                  className="button"
                  style={{ padding: "4px 10px", fontSize: "12px" }}
                  onClick={fetchHealthAndHistory}
                >
                  <RefreshCw size={13} />
                  <span>Actualiser</span>
                </button>
              </div>

              {attendances.length === 0 ? (
                <div
                  style={{
                    padding: "40px 20px",
                    textAlign: "center",
                    color: "var(--muted, #536b61)",
                    fontSize: "13px",
                  }}
                >
                  Aucun pointage facial récent enregistré aujourd'hui.
                </div>
              ) : (
                <div className="face-item-list">
                  {attendances.map((item) => {
                    const initials = `${item.prenom?.[0] || ""}${
                      item.nom?.[0] || ""
                    }`.toUpperCase();
                    const time = new Date(item.timestamp).toLocaleTimeString([], {
                      hour: "2-digit",
                      minute: "2-digit",
                      second: "2-digit",
                    });
                    const date = new Date(item.timestamp).toLocaleDateString();

                    return (
                      <div key={item.id} className="face-list-item">
                        <div className="face-list-item-left">
                          <div className="face-item-avatar">
                            {initials || "A"}
                          </div>
                          <div className="face-item-info">
                            <div className="face-item-name">
                              {item.prenom} {item.nom}
                            </div>
                            <div className="face-item-meta">
                              {time} • {date}
                            </div>
                          </div>
                        </div>
                        <span
                          className={`tag-badge ${
                            item.type === "ARRIVAL" ? "arrival" : "departure"
                          }`}
                        >
                          {item.type === "ARRIVAL" ? "Arrivée" : "Départ"}
                        </span>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        )}
      </div>

      <KioskExitModal
        isOpen={showExitModal}
        onCancel={cancelExit}
        onConfirm={confirmExitWithPassword}
        error={exitError}
        isVerifying={isVerifying}
      />
    </>
  );
}
