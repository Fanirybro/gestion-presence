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
  ArrowLeft,
  ArrowRight,
  LoaderCircle,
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
      const { challengeId, direction } = await faceApi.startChallenge();
      if (!cameraStillActive()) return;
      const frames = [capture()];
      setCaptureStep({ phase: "turn", direction, captured: 0 });
      playBeep(700);

      for (let i = 1; i < 8; i++) {
        await new Promise(resolve => setTimeout(resolve, 400));
        if (!cameraStillActive()) return;
        frames.push(capture());
        setCaptureStep({ phase: "turn", direction, captured: i });
      }

      setCaptureStep({ phase: "verify" });
      const res = await faceApi.checkIn(challengeId, frames);
      if (!cameraStillActive()) return;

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
          title: res.livenessRejected ? "Mouvement non validé" : "Visage non reconnu",
          agent: null,
          message:
            res.message ||
            "Profil non répertorié. Veuillez vous rapprocher de l'administration pour l'enrôlement.",
        });
        setResultCooldown(4);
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

    const interval = setInterval(async () => {
      if (isDetecting || !videoRef.current || videoRef.current.readyState < 2) return;
      isDetecting = true;

      try {
        const detection = await detectSingleFace(videoRef.current);
        if (!isMounted) return;

        if (!detection) {
          setFaceAlignment({
            isCentered: false,
            reason: "no_face",
            message: "Placez votre visage dans le repère circulaire",
          });
        } else {
          const alignment = checkFaceAlignment(detection, videoRef.current);
          setFaceAlignment(alignment);

          if (alignment.isCentered) void performCheckIn();
        }
      } catch {
        // Détection silencieuse
      } finally {
        isDetecting = false;
      }
    }, 250);

    return () => {
      isMounted = false;
      clearInterval(interval);
    };
  }, [cameraActive, cameraModal, isProcessing, performCheckIn]);

  const reticleClass = `face-reticle ${
    faceAlignment.isCentered ? "aligned" : faceAlignment.reason === "no_face" ? "" : "warning"
  }`;

  const isTurning = captureStep?.phase === "turn";
  const turnLeft = captureStep?.direction === "left";
  const TurnArrow = turnLeft ? ArrowLeft : ArrowRight;
  const rotationLabel = turnLeft ? "Tournez un peu à gauche" : "Tournez un peu à droite";
  const cameraStatus = isTurning ? rotationLabel
    : captureStep?.phase === "verify" ? "Vérification…"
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
                healthStatus?.pythonService?.online ? "online" : "offline"
              }`}
              title={
                healthStatus?.pythonService?.online
                  ? `Service actif : ${healthStatus.pythonService.engine}`
                  : "Service injoignable"
              }
            >
              <span className="dot" />
              <span>
                {healthStatus?.pythonService?.online ? "Service actif" : "Hors ligne"}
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
                <video ref={videoRef} autoPlay playsInline muted />
                <canvas ref={canvasRef} style={{ display: "none" }} />

                {/* Réticule de visée (visible quand aucun modal n'est affiché) */}
                {cameraModal === null && <div className={reticleClass} />}

                {cameraModal === null && (
                  <>
                    {isTurning && (
                      <div
                        className={`face-turn-arrow ${turnLeft ? "left" : "right"}`}
                        aria-hidden="true"
                      >
                        <TurnArrow strokeWidth={3} />
                      </div>
                    )}
                    <div className="face-camera-prompt">
                      <span role="status" className="face-camera-prompt-label">
                        {captureStep?.phase === "verify" && <LoaderCircle size={18} aria-hidden="true" />}
                        {cameraStatus}
                      </span>
                      {isTurning && (
                        <progress
                          className="face-turn-progress"
                          max={7}
                          value={captureStep.captured}
                          aria-label="Progression de la capture"
                        />
                      )}
                    </div>
                  </>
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
                    ? isTurning ? "Gardez les deux yeux visibles jusqu’à la fin de la capture." : cameraStatus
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
