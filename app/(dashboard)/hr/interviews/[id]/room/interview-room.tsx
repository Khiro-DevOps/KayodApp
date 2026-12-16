"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { CheckCircle2, ClipboardCheck, Expand, FileText, Loader2, Mic, MicOff, Minimize2, MonitorOff, MonitorUp, PhoneOff, Shrink, Sparkles, Video, VideoOff } from "lucide-react";
import { KayodLogo } from "@/components/brand/KayodLogo";
import { createClient } from "@/lib/supabase/client";
import { acquireMediaStream, parseMediaDeviceError } from "@/lib/media-devices";
import { DEFAULT_STUN_URL } from "@/lib/webrtc-ice";
import {
  endInterviewFromRoom,
  markInterviewInProgress,
  recordInterviewCallHangup,
} from "../../actions";
import { submitTechnicalScorecardAction } from "@/app/actions/technical-interviews";
import {
  formatAiMinutesForNotes,
  type AiInterviewMinutes,
} from "@/lib/interview-minutes";
import {
  computeOverallScore,
  isScorecardLocked,
  SCORECARD_DIMENSIONS,
  SCORECARD_RECOMMENDATIONS,
  type TechnicalRecommendation,
  type TechnicalScorecardRecord,
} from "@/lib/technical-interviews";
import { toast } from "sonner";
import UnifiedInterviewNotes from "@/components/hr/UnifiedInterviewNotes";

interface InterviewRoomProps {
  roomId: string;
  interviewId: string;
  interviewType?: "hr_interview" | "technical_interview";
  applicationId?: string;
  initialHrNotes: string | null;
  initialRating?: "poor" | "avg" | "excel" | null;
  initialAiMinutes?: AiInterviewMinutes | null;
  initialAiTranscript?: string | null;
  candidateName?: string | null;
  jobTitle?: string | null;
  remotePeerName?: string | null;
  remotePeerPosition?: string | null;
  isHR: boolean;
  isSupervisorTechnical?: boolean;
  backUrl?: string;
  initialScorecard?: TechnicalScorecardRecord | null;
  applicationStatus?: string | null;
  closesAt?: string | null;
  scheduledEndAt?: string | null;
  upcomingNextInterview?: {
    id: string;
    candidateName: string;
    scheduledAt: string;
  } | null;
}

type ConnectionState = "connecting" | "connected" | "disconnected" | "failed";

const statusMap: Record<ConnectionState, { label: string; color: string }> = {
  connecting: { label: "Connecting…", color: "bg-yellow-400" },
  connected: { label: "Connected", color: "bg-green-500" },
  disconnected: { label: "Disconnected", color: "bg-red-500" },
  failed: { label: "Poor connection", color: "bg-red-600" },
};

export default function InterviewRoom({
  roomId,
  interviewId,
  interviewType,
  applicationId,
  initialHrNotes,
  initialRating = null,
  initialAiMinutes = null,
  initialAiTranscript = null,
  candidateName,
  jobTitle = null,
  remotePeerName = null,
  remotePeerPosition = null,
  isHR,
  isSupervisorTechnical = false,
  backUrl,
  initialScorecard = null,
  applicationStatus = "technical_interview",
  closesAt,
  scheduledEndAt = null,
  upcomingNextInterview = null,
}: InterviewRoomProps) {
  const isHost = isHR || isSupervisorTechnical;
  const resolvedInterviewType: "hr_interview" | "technical_interview" =
    interviewType ?? (isSupervisorTechnical ? "technical_interview" : "hr_interview");
  const remotePeerLabel = isHost
    ? `${candidateName || "Candidate"} (Candidate)`
    : remotePeerName && remotePeerPosition
      ? `${remotePeerName} • ${remotePeerPosition}`
      : remotePeerName || remotePeerPosition || "Interviewer";
  const resolvedBackUrl =
    backUrl ?? (isSupervisorTechnical ? "/employee/team?tab=interviews" : isHR ? "/hr/interviews" : "/applicant/interviews");
  const router = useRouter();
  const supabaseRef = useRef<ReturnType<typeof createClient> | null>(null);
  const pcRef = useRef<RTCPeerConnection | null>(null);
  const channelRef = useRef<ReturnType<ReturnType<typeof createClient>["channel"]> | null>(null);
  const localStreamRef = useRef<MediaStream | null>(null);
  const screenShareStreamRef = useRef<MediaStream | null>(null);
  const screenSenderRef = useRef<RTCRtpSender | null>(null);
  const remoteCameraStreamRef = useRef<MediaStream | null>(null);
  const remoteScreenStreamRef = useRef<MediaStream | null>(null);
  const notesRef = useRef(initialHrNotes ?? "");
  const joinPingRef = useRef<number | null>(null);
  const autosaveRef = useRef<number | null>(null);
  const offerSentRef = useRef(false);
  const iceConfigRef = useRef<RTCConfiguration>({ iceServers: [{ urls: DEFAULT_STUN_URL }] });
  const reconnectRef = useRef<(() => Promise<void>) | null>(null);
  const renegotiateRef = useRef<(() => Promise<void>) | null>(null);
  const [connectionState, setConnectionState] = useState<ConnectionState>("connecting");
  const [isMuted, setIsMuted] = useState(false);
  const [isCameraOff, setIsCameraOff] = useState(false);
  const [isSharing, setIsSharing] = useState(false);
  const [isRemoteSharing, setIsRemoteSharing] = useState(false);
  const [hasRemoteScreenStream, setHasRemoteScreenStream] = useState(false);
  const [isEnding, setIsEnding] = useState(false);
  const [isCompletingInterview, setIsCompletingInterview] = useState(false);
  const [peerLeft, setPeerLeft] = useState(false);
  const peerLeftRef = useRef(false);
  const [notes, setNotes] = useState(initialHrNotes ?? "");
  const [evaluation, setEvaluation] = useState<"poor" | "avg" | "excel" | null>(initialRating);
  const [hasRemoteStream, setHasRemoteStream] = useState(false);
  const [hasVideo, setHasVideo] = useState(true);
  const [hasAudio, setHasAudio] = useState(true);
  const [deviceError, setDeviceError] = useState<string | null>(null);
  const [viewportOrientation, setViewportOrientation] = useState<"portrait" | "landscape">("landscape");
  const [remoteOrientation, setRemoteOrientation] = useState<"portrait" | "landscape" | null>(null);
  const [remoteFitOverride, setRemoteFitOverride] = useState<"auto" | "contain" | "cover">("auto");
  const [localOrientation, setLocalOrientation] = useState<"portrait" | "landscape">("landscape");
  const [localFacingMode, setLocalFacingMode] = useState<"user" | "environment">("user");
  const localVideoRef = useRef<HTMLVideoElement>(null);
  const remoteVideoRef = useRef<HTMLVideoElement>(null);
  const remoteScreenVideoRef = useRef<HTMLVideoElement>(null);
  const remotePipVideoRef = useRef<HTMLVideoElement>(null);
  const [isSidePanelCollapsed, setIsSidePanelCollapsed] = useState(false);
  const [overtimeSeconds, setOvertimeSeconds] = useState<number | null>(null);
  const [remainingSeconds, setRemainingSeconds] = useState<number | null>(null);
  const [showEndingWarning, setShowEndingWarning] = useState(false);
  const [dismissedHeadsUp, setDismissedHeadsUp] = useState(false);
  const [techScores, setTechScores] = useState({
    technical_depth: initialScorecard?.technical_depth ?? 4,
    problem_solving: initialScorecard?.problem_solving ?? 4,
    communication: initialScorecard?.communication ?? 4,
    role_fit: initialScorecard?.role_fit ?? 4,
  });
  const [techRecommendation, setTechRecommendation] = useState<TechnicalRecommendation>(
    initialScorecard?.recommendation ?? "hire"
  );
  const [techNotes, setTechNotes] = useState<string>(initialScorecard?.evaluation_notes ?? "");
  const [isSavingScorecard, setIsSavingScorecard] = useState(false);
  const [scorecardSavedMsg, setScorecardSavedMsg] = useState<string | null>(null);
  const scorecardLocked = isScorecardLocked(applicationStatus);

  // AI Minute Maker state (host-only, hidden from applicant)
  const [drawerTab, setDrawerTab] = useState<"primary" | "ai_minutes">("primary");
  const [aiTranscript, setAiTranscript] = useState<string>(initialAiTranscript ?? "");
  const [interimTranscript, setInterimTranscript] = useState<string>("");
  const [aiMinutes, setAiMinutes] = useState<AiInterviewMinutes | null>(initialAiMinutes);
  const [isListeningSpeech, setIsListeningSpeech] = useState(false);
  const [speechSupported, setSpeechSupported] = useState(true);
  const [isGeneratingMinutes, setIsGeneratingMinutes] = useState(false);
  const speechRecognitionRef = useRef<{
    continuous: boolean;
    interimResults: boolean;
    lang: string;
    onresult: ((event: unknown) => void) | null;
    onerror: ((event: unknown) => void) | null;
    onend: (() => void) | null;
    start: () => void;
    stop: () => void;
  } | null>(null);
  const listeningDesiredRef = useRef(false);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const win = window as unknown as {
      SpeechRecognition?: new () => typeof speechRecognitionRef.current;
      webkitSpeechRecognition?: new () => typeof speechRecognitionRef.current;
    };
    if (!win.SpeechRecognition && !win.webkitSpeechRecognition) {
      setSpeechSupported(false);
    }
    return () => {
      listeningDesiredRef.current = false;
      try {
        speechRecognitionRef.current?.stop();
      } catch {
        // Ignore cleanup stop errors
      }
    };
  }, []);

  const toggleSpeechCapture = () => {
    if (!isHost || typeof window === "undefined") return;
    if (isListeningSpeech) {
      listeningDesiredRef.current = false;
      try {
        speechRecognitionRef.current?.stop();
      } catch {
        // Ignore stop errors
      }
      setIsListeningSpeech(false);
      setInterimTranscript("");
      return;
    }

    const win = window as unknown as {
      SpeechRecognition?: new () => NonNullable<typeof speechRecognitionRef.current>;
      webkitSpeechRecognition?: new () => NonNullable<typeof speechRecognitionRef.current>;
    };
    const SpeechRecCtor = win.SpeechRecognition ?? win.webkitSpeechRecognition;
    if (!SpeechRecCtor) {
      setSpeechSupported(false);
      toast.error("Live speech-to-text is not supported in this browser. You can type or paste notes below.");
      return;
    }

    try {
      const recognition = new SpeechRecCtor();
      recognition.continuous = true;
      recognition.interimResults = true;
      recognition.lang = "en-PH";

      recognition.onresult = (event: unknown) => {
        const resEvent = event as {
          resultIndex: number;
          results: ArrayLike<{
            isFinal: boolean;
            0: { transcript: string };
          }>;
        };
        let finalChunk = "";
        let interimChunk = "";
        for (let i = resEvent.resultIndex; i < resEvent.results.length; i++) {
          const item = resEvent.results[i];
          const text = item?.[0]?.transcript ?? "";
          if (item?.isFinal) {
            finalChunk += text + " ";
          } else {
            interimChunk += text;
          }
        }
        if (finalChunk.trim()) {
          setAiTranscript((prev) => (prev ? `${prev.trimEnd()} ${finalChunk.trim()}` : finalChunk.trim()));
        }
        setInterimTranscript(interimChunk);
      };

      recognition.onerror = () => {
        setInterimTranscript("");
      };

      recognition.onend = () => {
        setInterimTranscript("");
        if (listeningDesiredRef.current) {
          try {
            recognition.start();
          } catch {
            listeningDesiredRef.current = false;
            setIsListeningSpeech(false);
          }
        } else {
          setIsListeningSpeech(false);
        }
      };

      speechRecognitionRef.current = recognition;
      listeningDesiredRef.current = true;
      recognition.start();
      setIsListeningSpeech(true);
    } catch {
      listeningDesiredRef.current = false;
      setIsListeningSpeech(false);
      toast.error("Unable to start speech capture. Please type or paste transcript notes.");
    }
  };

  const handleGenerateAiMinutes = async () => {
    if (!isHost || isGeneratingMinutes) return;
    const manualNotes = isSupervisorTechnical ? techNotes : notes;
    if (!aiTranscript.trim() && !manualNotes.trim()) {
      toast.error("Capture speech or add interview notes first before generating AI minutes.");
      return;
    }

    setIsGeneratingMinutes(true);
    try {
      const response = await fetch(`/api/interviews/${encodeURIComponent(interviewId)}/generate-minutes`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          transcript: aiTranscript.trim(),
          manualNotes: manualNotes.trim(),
          interviewType: resolvedInterviewType,
          candidateName: candidateName ?? "Candidate",
          jobTitle: jobTitle ?? "Open Role",
        }),
      });
      const payload = (await response.json().catch(() => ({}))) as {
        minutes?: AiInterviewMinutes;
        error?: string;
      };
      if (!response.ok || !payload.minutes) {
        toast.error(payload.error ?? "Failed to generate AI minutes.");
        return;
      }
      setAiMinutes(payload.minutes);
      toast.success("AI Interview Minutes generated & saved.");
    } catch {
      toast.error("Network error while generating AI minutes.");
    } finally {
      setIsGeneratingMinutes(false);
    }
  };

  const handleInsertMinutesIntoNotes = () => {
    if (!aiMinutes) return;
    const formatted = formatAiMinutesForNotes(aiMinutes);
    if (!formatted) return;

    if (isSupervisorTechnical) {
      setTechNotes((prev) => (prev.trim() ? `${prev.trimEnd()}\n\n${formatted}` : formatted));
    } else if (isHR) {
      const nextNotes = notesRef.current.trim()
        ? `${notesRef.current.trimEnd()}\n\n${formatted}`
        : formatted;
      setNotes(nextNotes);
      notesRef.current = nextNotes;
      void persistHrNotes().catch(() => {});
    }
    setDrawerTab("primary");
    toast.success(
      isSupervisorTechnical
        ? "Inserted AI minutes into Technical Scorecard notes."
        : "Inserted AI minutes into HR Interview Notes."
    );
  };

  useEffect(() => {
    void markInterviewInProgress(interviewId).catch(() => {});
  }, [interviewId]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const syncViewport = () => {
      setViewportOrientation(window.innerHeight > window.innerWidth ? "portrait" : "landscape");
    };
    syncViewport();
    window.addEventListener("resize", syncViewport);
    return () => window.removeEventListener("resize", syncViewport);
  }, []);

  useEffect(() => {
    const targetEndIso = scheduledEndAt ?? closesAt;
    if (!targetEndIso) return;
    const endMs = new Date(targetEndIso).getTime();
    if (Number.isNaN(endMs)) return;

    const update = () => {
      const diffMs = endMs - Date.now();
      if (diffMs > 0) {
        setOvertimeSeconds(null);
        setRemainingSeconds(Math.ceil(diffMs / 1000));
        setShowEndingWarning(diffMs <= 5 * 60_000);
      } else {
        setShowEndingWarning(false);
        setRemainingSeconds(0);
        setOvertimeSeconds(Math.max(0, Math.floor(Math.abs(diffMs) / 1000)));
      }
    };
    update();
    const timer = window.setInterval(update, 1000);
    return () => window.clearInterval(timer);
  }, [scheduledEndAt, closesAt]);

  useEffect(() => {
    const seededNotes = initialHrNotes ?? "";
    setNotes(seededNotes);
    notesRef.current = seededNotes;
  }, [applicationId, interviewId, initialHrNotes]);

  useEffect(() => {
    notesRef.current = notes;
  }, [notes]);

  const ensureSupabase = () => {
    if (!supabaseRef.current) {
      supabaseRef.current = createClient();
    }

    return supabaseRef.current;
  };

  const safePlayVideo = async (videoElement: HTMLVideoElement | null, stream: MediaStream | null) => {
    if (!videoElement || !stream) return;

    if (videoElement.srcObject !== stream) {
      videoElement.srcObject = stream;
      try {
        await videoElement.play();
      } catch (error) {
        if (!(error instanceof DOMException) || error.name !== "AbortError") {
          console.error("Video play error:", error);
        }
      }
    }
  };

  const persistHrNotes = async () => {
    if (!isHR) return;

    const response = await fetch("/api/save-hr-notes", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ interviewId, notes: notesRef.current }),
    });

    if (!response.ok) {
      const payload = await response.json().catch(() => ({ error: "Failed to save interview notes" }));
      throw new Error(payload?.error || "Failed to save interview notes");
    }
  };

  const stopStream = (stream: MediaStream | null) => {
    stream?.getTracks().forEach((track) => track.stop());
  };

  const clearJoinPing = () => {
    if (joinPingRef.current) {
      window.clearInterval(joinPingRef.current);
      joinPingRef.current = null;
    }
  };

  const setLocalPreview = (stream: MediaStream | null) => {
    void safePlayVideo(localVideoRef.current, stream);
  };

  const revertFromScreenShare = async () => {
    if (screenSenderRef.current && pcRef.current) {
      try {
        pcRef.current.removeTrack(screenSenderRef.current);
      } catch {
        // Ignore if sender already removed
      }
      screenSenderRef.current = null;
    }

    if (screenShareStreamRef.current) {
      stopStream(screenShareStreamRef.current);
      screenShareStreamRef.current = null;
    }

    if (localStreamRef.current) {
      setLocalPreview(localStreamRef.current);
    }

    setIsSharing(false);
    const myRole = isHost ? "hr" : "applicant";
    void channelRef.current?.send({
      type: "broadcast",
      event: "screen-share",
      payload: { sharing: false, active: false, role: myRole, senderRole: myRole },
    });
    await renegotiateRef.current?.().catch(() => { });
  };

  useEffect(() => {
    if (hasRemoteScreenStream && isRemoteSharing) {
      void safePlayVideo(remoteScreenVideoRef.current, remoteScreenStreamRef.current);
      void safePlayVideo(remotePipVideoRef.current, remoteCameraStreamRef.current);
    } else if (remoteCameraStreamRef.current) {
      void safePlayVideo(remoteVideoRef.current, remoteCameraStreamRef.current);
    }
  }, [hasRemoteScreenStream, isRemoteSharing]);

  useEffect(() => {
    const supabase = ensureSupabase();
    let active = true;
    const pendingIceCandidates: RTCIceCandidateInit[] = [];

    const sendJoinSignal = async () => {
      if (!active) return;
      await channelRef.current?.send({
        type: "broadcast",
        event: "join",
        payload: { role: isHost ? "hr" : "applicant" },
      });
    };

    const createAndSendOffer = async (forceRenegotiate = false) => {
      if (!active || !pcRef.current || !channelRef.current) return;
      if (!forceRenegotiate && offerSentRef.current) return;

      offerSentRef.current = true;

      const offer = await pcRef.current.createOffer();
      if (!active) return;
      await pcRef.current.setLocalDescription(offer);
      if (!active) return;

      const myRole = isHost ? "hr" : "applicant";
      await channelRef.current.send({
        type: "broadcast",
        event: "offer",
        payload: { sdp: offer, senderRole: myRole },
      });
    };

    renegotiateRef.current = () => createAndSendOffer(true);

    const loadIceConfig = async (): Promise<RTCConfiguration> => {
      const fallback: RTCConfiguration = { iceServers: [{ urls: DEFAULT_STUN_URL }] };
      try {
        const iceResponse = await fetch("/api/turn-credentials", { cache: "no-store" });
        if (!iceResponse.ok) return fallback;
        const data = (await iceResponse.json()) as Partial<RTCConfiguration>;
        if (!Array.isArray(data?.iceServers) || data.iceServers.length === 0) {
          return fallback;
        }
        return { iceServers: data.iceServers };
      } catch {
        return fallback;
      }
    };

    const createPeerConnection = (iceConfig: RTCConfiguration, stream: MediaStream) => {
      const pc = new RTCPeerConnection(iceConfig);
      pcRef.current = pc;

      stream.getTracks().forEach((track) => {
        if (track.readyState === "live") {
          pc.addTrack(track, stream);
        }
      });

      pc.onicecandidate = ({ candidate }) => {
        if (!active || !candidate || !channelRef.current) return;

        void channelRef.current.send({
          type: "broadcast",
          event: "ice-candidate",
          payload: { candidate, senderRole: isHost ? "hr" : "applicant" },
        });
      };

      pc.ontrack = (event) => {
        if (!active) return;
        const remoteStream = event.streams[0];
        if (!remoteStream) return;

        peerLeftRef.current = false;
        setPeerLeft(false);

        if (
          !remoteCameraStreamRef.current ||
          remoteCameraStreamRef.current.id === remoteStream.id
        ) {
          remoteCameraStreamRef.current = remoteStream;
          void safePlayVideo(remoteVideoRef.current, remoteStream);
          void safePlayVideo(remotePipVideoRef.current, remoteStream);
          setHasRemoteStream(true);
        } else if (event.track.kind === "video") {
          remoteScreenStreamRef.current = remoteStream;
          setHasRemoteScreenStream(true);
          void safePlayVideo(remoteScreenVideoRef.current, remoteStream);
          event.track.onended = () => {
            if (!active) return;
            remoteScreenStreamRef.current = null;
            setHasRemoteScreenStream(false);
          };
          remoteStream.onremovetrack = () => {
            if (!active) return;
            if (remoteStream.getVideoTracks().length === 0) {
              remoteScreenStreamRef.current = null;
              setHasRemoteScreenStream(false);
            }
          };
        }
      };

      pc.onconnectionstatechange = () => {
        if (!active) return;
        const state = pc.connectionState;
        if (state === "connected") {
          clearJoinPing();
          peerLeftRef.current = false;
          setPeerLeft(false);
        } else if (state === "disconnected" || state === "closed") {
          peerLeftRef.current = true;
          setPeerLeft(true);
          remoteCameraStreamRef.current = null;
          remoteScreenStreamRef.current = null;
          if (remoteVideoRef.current) {
            remoteVideoRef.current.srcObject = null;
          }
          setHasRemoteStream(false);
          setHasRemoteScreenStream(false);
          setIsRemoteSharing(false);
          offerSentRef.current = false;
        }

        setConnectionState(
          state === "connected"
            ? "connected"
            : state === "failed"
              ? "failed"
              : state === "disconnected" || state === "closed"
                ? "disconnected"
                : "connecting"
        );
      };

      return pc;
    };

    const startJoinSignaling = async () => {
      await sendJoinSignal();

      if (!isHost) {
        clearJoinPing();
        joinPingRef.current = window.setInterval(() => {
          if (!active || pcRef.current?.connectionState === "connected") {
            clearJoinPing();
            return;
          }

          void sendJoinSignal();
        }, 2500);
      }
    };

    const reconnectPeer = async () => {
      if (!active || !localStreamRef.current) return;
      offerSentRef.current = false;
      clearJoinPing();
      pendingIceCandidates.length = 0;

      const previousPc = pcRef.current;
      pcRef.current = null;
      previousPc?.close();

      setHasRemoteStream(false);
      setConnectionState("connecting");

      createPeerConnection(iceConfigRef.current, localStreamRef.current);
      if (channelRef.current) {
        await startJoinSignaling();
      }
    };

    reconnectRef.current = reconnectPeer;

    const setup = async () => {
      try {
        const iceConfig = await loadIceConfig();
        if (!active) return;
        iceConfigRef.current = iceConfig;

        // Gracefully acquire media devices with fallback strategy
        const mediaResult = await acquireMediaStream({
          preferVideo: true,
          preferAudio: true,
        });

        if (!active) {
          if (mediaResult?.stream) stopStream(mediaResult.stream);
          return;
        }

        if (!mediaResult) {
          const error = new Error("No media devices available");
          const deviceErr = parseMediaDeviceError(error);
          setDeviceError(deviceErr.message);
          setConnectionState("failed");
          return;
        }

        const stream = mediaResult.stream;

        // Update state with actual device availability
        setHasVideo(mediaResult.hasVideo);
        setHasAudio(mediaResult.hasAudio);

        const videoTrack = stream.getVideoTracks()[0];
        if (videoTrack) {
          const settings = videoTrack.getSettings();
          if (settings.facingMode === "environment" || settings.facingMode === "user") {
            setLocalFacingMode(settings.facingMode);
          }
          if (settings.width && settings.height) {
            setLocalOrientation(settings.height > settings.width ? "portrait" : "landscape");
          }
        }

        localStreamRef.current = stream;
        setLocalPreview(stream);

        createPeerConnection(iceConfig, stream);

        const myRole = isHost ? "hr" : "applicant";
        // Key signaling channel strictly by unique interviewId so overtime calls never collide
        const channel = supabase.channel(`interview-room-${interviewId}`, {
          config: { presence: { key: myRole } },
        });
        channelRef.current = channel;

        const handleRemotePeerLeft = () => {
          if (!active) return;
          peerLeftRef.current = true;
          setPeerLeft(true);
          remoteCameraStreamRef.current = null;
          remoteScreenStreamRef.current = null;
          if (remoteVideoRef.current) {
            remoteVideoRef.current.srcObject = null;
          }
          setHasRemoteStream(false);
          setHasRemoteScreenStream(false);
          setIsRemoteSharing(false);
          setConnectionState("disconnected");
          offerSentRef.current = false;
          pendingIceCandidates.length = 0;

          // Prepare a clean peer connection so the host/applicant can automatically reconnect on rejoin
          if (localStreamRef.current) {
            const stalePc = pcRef.current;
            pcRef.current = null;
            stalePc?.close();
            createPeerConnection(iceConfigRef.current, localStreamRef.current);
          }
        };

        const applyRemoteDescription = async (description: RTCSessionDescriptionInit) => {
          if (!pcRef.current) return;
          await pcRef.current.setRemoteDescription(description);
          for (const candidate of pendingIceCandidates.splice(0)) {
            await pcRef.current.addIceCandidate(candidate);
          }
        };

        channel.on("broadcast", { event: "join" }, async (evt: { payload?: { role?: string } }) => {
          if (!active) return;
          const payload = evt?.payload;
          if (!isHost || payload?.role !== "applicant") return;

          const pcState = pcRef.current?.connectionState;
          const needsFreshConnection =
            peerLeftRef.current ||
            !pcRef.current ||
            pcState === "disconnected" ||
            pcState === "failed" ||
            pcState === "closed";

          if (needsFreshConnection && localStreamRef.current) {
            offerSentRef.current = false;
            pendingIceCandidates.length = 0;
            const stalePc = pcRef.current;
            pcRef.current = null;
            stalePc?.close();
            createPeerConnection(iceConfigRef.current, localStreamRef.current);
          }

          if (offerSentRef.current) return;
          peerLeftRef.current = false;
          setPeerLeft(false);
          setConnectionState("connecting");
          await createAndSendOffer().catch(() => {
            if (active) setConnectionState("failed");
          });
        });

        channel.on("broadcast", { event: "leave" }, (evt: { payload?: { role?: string } }) => {
          if (!active) return;
          if (evt?.payload?.role === myRole) return;
          handleRemotePeerLeft();
        });

        channel.on("presence", { event: "leave" }, ({ key }: { key?: string }) => {
          if (!active || !key || key === myRole) return;
          handleRemotePeerLeft();
        });

        channel.on("broadcast", { event: "offer" }, async (evt: { payload?: { sdp?: RTCSessionDescriptionInit; senderRole?: string } }) => {
          if (!active) return;
          const payload = evt?.payload;
          const myRole = isHost ? "hr" : "applicant";
          if (payload?.senderRole === myRole) return;
          if (!payload?.senderRole && isHost) return;
          if (!pcRef.current || !payload?.sdp) return;

          try {
            await applyRemoteDescription(payload.sdp);
            if (!active) return;
            const answer = await pcRef.current.createAnswer();
            if (!active) return;
            await pcRef.current.setLocalDescription(answer);
            if (!active) return;
            await channel.send({
              type: "broadcast",
              event: "answer",
              payload: { sdp: answer, senderRole: myRole },
            });
          } catch {
            if (active) setConnectionState("failed");
          }
        });

        channel.on("broadcast", { event: "answer" }, async (evt: { payload?: { sdp?: RTCSessionDescriptionInit; senderRole?: string } }) => {
          if (!active) return;
          const payload = evt?.payload;
          const myRole = isHost ? "hr" : "applicant";
          if (payload?.senderRole === myRole) return;
          if (!payload?.senderRole && !isHost) return;
          if (!pcRef.current || !payload?.sdp) return;

          try {
            await applyRemoteDescription(payload.sdp);
          } catch {
            if (active) setConnectionState("failed");
          }
        });

        channel.on("broadcast", { event: "ice-candidate" }, async (evt: { payload?: { candidate?: RTCIceCandidateInit; senderRole?: string } }) => {
          if (!active) return;
          const payload = evt?.payload;
          const myRole = isHost ? "hr" : "applicant";
          if (payload?.senderRole && payload.senderRole === myRole) return;
          try {
            if (!payload?.candidate || !pcRef.current) return;
            if (pcRef.current.remoteDescription) {
              await pcRef.current.addIceCandidate(payload.candidate);
            } else {
              pendingIceCandidates.push(payload.candidate);
            }
          } catch {
            if (active) setConnectionState("failed");
          }
        });

        channel.on("broadcast", { event: "screen-share" }, (evt: { payload?: { sharing?: boolean; active?: boolean; role?: string; senderRole?: string } }) => {
          if (!active) return;
          const payload = evt?.payload;
          const myRole = isHost ? "hr" : "applicant";
          const sender = payload?.senderRole ?? payload?.role;
          if (sender === myRole) return;
          const activeFlag = Boolean(payload?.active ?? payload?.sharing);
          setIsRemoteSharing(activeFlag);
          if (!activeFlag) {
            remoteScreenStreamRef.current = null;
            setHasRemoteScreenStream(false);
          }
        });

        await channel.subscribe(async (status: string) => {
          if (!active || status !== "SUBSCRIBED") return;
          await channel.track({ role: myRole }).catch(() => {});
          await startJoinSignaling();
        });

      } catch (error) {
        if (!active) return;
        console.error("Failed to initialize interview room:", error);

        // Parse device-specific errors
        if (error instanceof Error && (
          error.name === "NotFoundError" ||
          error.name === "NotAllowedError" ||
          error.name === "NotReadableError" ||
          error.name === "SecurityError"
        )) {
          const deviceErr = parseMediaDeviceError(error);
          setDeviceError(deviceErr.message);
        } else {
          setDeviceError("Failed to initialize interview. Please check your connection and try again.");
        }

        setConnectionState("failed");
      }
    };

    void setup();

    return () => {
      active = false;
      offerSentRef.current = false;
      clearJoinPing();

      if (autosaveRef.current) {
        window.clearInterval(autosaveRef.current);
        autosaveRef.current = null;
      }

      if (screenShareStreamRef.current) {
        stopStream(screenShareStreamRef.current);
        screenShareStreamRef.current = null;
      }

      const pc = pcRef.current;
      pcRef.current = null;
      pc?.close();

      stopStream(localStreamRef.current);
      localStreamRef.current = null;

      reconnectRef.current = null;
      if (channelRef.current) {
        void supabase.removeChannel(channelRef.current);
        channelRef.current = null;
      }
    };
  }, [interviewId, isHR, roomId]);

  useEffect(() => {
    if (!isHR) return;

    if (autosaveRef.current) {
      window.clearInterval(autosaveRef.current);
    }

    autosaveRef.current = window.setInterval(() => {
      void persistHrNotes().catch((error) => {
        console.error("Failed to autosave interview notes:", error);
      });
    }, 10000);

    return () => {
      if (autosaveRef.current) {
        window.clearInterval(autosaveRef.current);
        autosaveRef.current = null;
      }
    };
  }, [interviewId, isHR]);

  useEffect(() => {
    if (!isHR) return;

    const handleBeforeUnload = () => {
      const payload = new Blob([JSON.stringify({ interviewId, notes: notesRef.current })], {
        type: "application/json",
      });

      navigator.sendBeacon("/api/save-hr-notes", payload);
    };

    window.addEventListener("beforeunload", handleBeforeUnload);
    return () => window.removeEventListener("beforeunload", handleBeforeUnload);
  }, [interviewId, isHR]);

  const toggleMute = () => {
    const stream = localStreamRef.current;
    if (!stream || !hasAudio) return;

    stream.getAudioTracks().forEach((track) => {
      track.enabled = !track.enabled;
    });

    setIsMuted((prev) => !prev);
  };

  const toggleCamera = () => {
    const stream = localStreamRef.current;
    if (!stream || !hasVideo) return;

    stream.getVideoTracks().forEach((track) => {
      track.enabled = !track.enabled;
    });

    setIsCameraOff((prev) => !prev);
  };

  const toggleScreenShare = async () => {
    try {
      if (isSharing) {
        await revertFromScreenShare();
        return;
      }

      const screenStream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: false });
      const screenTrack = screenStream.getVideoTracks()[0];
      if (!screenTrack) {
        stopStream(screenStream);
        return;
      }

      screenShareStreamRef.current = screenStream;

      if (pcRef.current) {
        screenSenderRef.current = pcRef.current.addTrack(screenTrack, screenStream);
      }

      screenTrack.onended = () => {
        void revertFromScreenShare();
      };

      setIsSharing(true);
      const myRole = isHost ? "hr" : "applicant";
      void channelRef.current?.send({
        type: "broadcast",
        event: "screen-share",
        payload: { sharing: true, active: true, role: myRole, senderRole: myRole },
      });
      await renegotiateRef.current?.().catch(() => { });
    } catch (error) {
      if (error instanceof Error && error.name === "NotAllowedError") {
        console.warn("Screen share cancelled by user");
      } else {
        console.error("Failed to start screen share:", error);
        setDeviceError("Failed to share screen. Please try again.");
      }
    }
  };

  const closeSessionResources = async () => {
    if (autosaveRef.current) {
      window.clearInterval(autosaveRef.current);
      autosaveRef.current = null;
    }

    if (joinPingRef.current) {
      window.clearInterval(joinPingRef.current);
      joinPingRef.current = null;
    }

    if (screenShareStreamRef.current) {
      stopStream(screenShareStreamRef.current);
      screenShareStreamRef.current = null;
    }

    const localStream = localStreamRef.current;
    localStreamRef.current = null;
    if (localVideoRef.current) {
      localVideoRef.current.srcObject = null;
    }
    if (remoteVideoRef.current) {
      remoteVideoRef.current.srcObject = null;
    }
    localStream?.getTracks().forEach((track) => track.stop());

    const peerConnection = pcRef.current;
    pcRef.current = null;
    peerConnection?.close();

    const channel = channelRef.current;
    channelRef.current = null;
    if (channel) {
      await supabaseRef.current?.removeChannel(channel);
    }
  };

  const handleEndCall = async () => {
    if (isEnding) return;

    setIsEnding(true);
    try {
      const myRole = isHost ? "hr" : "applicant";
      await channelRef.current?.send({
        type: "broadcast",
        event: "leave",
        payload: { role: myRole },
      }).catch(() => {});

      if (isHR) {
        await persistHrNotes().catch(() => {});
      }

      // Record ended_at = now() while keeping status = 'in_progress' until HR explicitly confirms completion
      await recordInterviewCallHangup(interviewId).catch(() => {});

      await closeSessionResources();

      router.replace(resolvedBackUrl);
      router.refresh();
    } catch (error) {
      console.error("Failed to cleanly leave session:", error);
      router.replace(resolvedBackUrl);
    } finally {
      setIsEnding(false);
    }
  };

  const handleConfirmCompleteInterview = async () => {
    if (!isHR || isCompletingInterview) return;

    setIsCompletingInterview(true);
    try {
      const myRole = "hr";
      await channelRef.current?.send({
        type: "broadcast",
        event: "leave",
        payload: { role: myRole },
      }).catch(() => {});

      const result = await endInterviewFromRoom({
        interviewId,
        notes: notesRef.current,
        rating: evaluation,
      });
      if (!result.success) {
        toast.error(result.error ?? "Failed to complete interview.");
        return;
      }

      toast.success("Interview confirmed and marked as completed.");
      await closeSessionResources();
      router.replace(resolvedBackUrl);
      router.refresh();
    } catch (error) {
      console.error("Failed to complete interview:", error);
      toast.error("Failed to complete interview.");
    } finally {
      setIsCompletingInterview(false);
    }
  };

  const handleSaveTechnicalScorecard = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isSupervisorTechnical || scorecardLocked) return;
    if (!techNotes.trim()) {
      toast.error("Please add evaluation notes before submitting.");
      return;
    }
    setIsSavingScorecard(true);
    setScorecardSavedMsg(null);
    try {
      const res = await submitTechnicalScorecardAction({
        interviewScheduleId: interviewId,
        ...techScores,
        recommendation: techRecommendation,
        evaluation_notes: techNotes.trim(),
      });
      if (!res.success) {
        toast.error(res.error ?? "Failed to submit scorecard.");
        return;
      }
      setScorecardSavedMsg("Scorecard submitted to HR.");
      toast.success("Technical Scorecard submitted to HR.");
    } finally {
      setIsSavingScorecard(false);
    }
  };

  const connection = statusMap[connectionState];
  const formatMmSs = (totalSec: number) => {
    const mins = Math.floor(totalSec / 60);
    const secs = totalSec % 60;
    return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
  };

  if (connectionState === "failed" && deviceError) {
    return (
      <div className="flex h-dvh items-center justify-center bg-gradient-to-br from-[#F7F6FC] via-[#EFEBF9] to-[#E6E2F8] px-4">
        <div className="w-full max-w-sm space-y-4 rounded-3xl border border-[#1E1B4B]/10 bg-white/95 p-8 text-center shadow-xl">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-rose-50 text-rose-600">
            <VideoOff className="h-6 w-6" />
          </div>
          <h2 className="font-bold text-[#1E1B4B]">Camera/Microphone Error</h2>
          <p className="text-sm text-slate-600">{deviceError}</p>
          <div className="flex flex-col gap-2 pt-2">
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="w-full rounded-xl bg-[#1E1B4B] py-3 text-sm font-semibold text-white transition-colors hover:bg-[#2a2666]"
            >
              Retry
            </button>
            <a
              href={resolvedBackUrl}
              className="block w-full rounded-xl border border-slate-200 bg-white py-3 text-sm font-semibold text-slate-700 transition-colors hover:bg-slate-50"
            >
              Back to Interviews
            </a>
          </div>
        </div>
      </div>
    );
  }

  const effectiveRemoteFit: "contain" | "cover" =
    remoteFitOverride !== "auto"
      ? remoteFitOverride
      : remoteOrientation && remoteOrientation !== viewportOrientation
        ? "contain"
        : "cover";

  const handleRemoteVideoDimensions = (el: HTMLVideoElement | null) => {
    if (!el || !el.videoWidth || !el.videoHeight) return;
    setRemoteOrientation(el.videoHeight > el.videoWidth ? "portrait" : "landscape");
  };

  const handleLocalVideoDimensions = (el: HTMLVideoElement | null) => {
    if (!el || !el.videoWidth || !el.videoHeight) return;
    setLocalOrientation(el.videoHeight > el.videoWidth ? "portrait" : "landscape");
  };

  const toggleRemoteFit = () => {
    setRemoteFitOverride((prev) => {
      if (prev === "auto") {
        return effectiveRemoteFit === "contain" ? "cover" : "contain";
      }
      return prev === "contain" ? "cover" : "contain";
    });
  };

  const shouldMirrorLocalPip = localFacingMode === "user" && !isSharing;

  return (
    <div
      className={`fixed inset-0 z-50 h-dvh w-screen overflow-hidden ${
        effectiveRemoteFit === "contain" && hasRemoteStream
          ? "bg-slate-950 text-[#1E1B4B]"
          : "bg-gradient-to-br from-[#F7F6FC] via-[#EFEBF9] to-[#E6E2F8] text-[#1E1B4B]"
      }`}
    >
      {showEndingWarning && <div className="absolute left-1/2 top-4 z-40 -translate-x-1/2 rounded-full border border-amber-200 bg-amber-50 px-4 py-2 text-xs font-semibold text-amber-900 shadow-sm">Scheduled slot ends in less than 5 minutes (overtime stays open)</div>}
      {isHR && upcomingNextInterview && !dismissedHeadsUp && (
        <div className="absolute left-1/2 top-16 z-40 flex max-w-[calc(100vw-2rem)] -translate-x-1/2 items-center gap-3 rounded-full border border-indigo-200 bg-white/95 px-4 py-2 text-xs font-semibold text-[#1E1B4B] shadow-md backdrop-blur-md">
          <span>
            Heads up: Next interview with {upcomingNextInterview.candidateName}{" "}
            {new Date(upcomingNextInterview.scheduledAt).getTime() <= Date.now()
              ? "is already due"
              : `starts at ${new Date(upcomingNextInterview.scheduledAt).toLocaleTimeString("en-PH", { timeZone: "Asia/Manila", hour: "numeric", minute: "2-digit" })}`}
          </span>
          <button
            type="button"
            onClick={() => setDismissedHeadsUp(true)}
            className="rounded-full px-2 py-0.5 text-[11px] font-bold text-slate-500 hover:bg-slate-100"
          >
            Dismiss
          </button>
        </div>
      )}
      {(connectionState === "disconnected" || connectionState === "failed") && (
        <div className="absolute left-1/2 top-4 z-40 flex max-w-[calc(100vw-2rem)] -translate-x-1/2 items-center gap-3 rounded-full border border-rose-200 bg-white/95 px-4 py-2 text-xs font-semibold text-rose-800 shadow-lg backdrop-blur-md">
          <span className="truncate">
            {peerLeft
              ? `${remotePeerLabel} left the room. Waiting to rejoin...`
              : connectionState === "failed"
                ? "Connection lost. Click Reconnect to restore the call."
                : "Connection interrupted. Waiting or click Reconnect."}
          </span>
          <button
            type="button"
            onClick={() => void reconnectRef.current?.()}
            className="shrink-0 rounded-full bg-[#1E1B4B] px-3 py-1 text-xs font-semibold text-white transition-colors hover:bg-[#2a2666]"
          >
            Reconnect
          </button>
        </div>
      )}
      <div className="relative h-full w-full overflow-hidden">
        {hasRemoteScreenStream && isRemoteSharing ? (
          <>
            <video
              ref={remoteScreenVideoRef}
              autoPlay
              playsInline
              className="h-full w-full bg-[#EFEBF9] object-contain"
            />
            <div className="absolute left-4 top-16 sm:left-6 sm:top-20 z-20 flex flex-col items-start gap-2">
              <div className="h-32 w-24 overflow-hidden rounded-2xl border border-[#1E1B4B]/15 bg-[#EDE9F9] shadow-lg sm:h-44 sm:w-36">
                <video
                  ref={remotePipVideoRef}
                  autoPlay
                  playsInline
                  className="h-full w-full object-cover"
                />
              </div>
              <div className="max-w-[calc(100vw-2rem)] truncate rounded-full border border-[#1E1B4B]/10 bg-white/90 px-3 py-1 text-[11px] font-semibold text-[#1E1B4B] shadow-md backdrop-blur-xl">
                {remotePeerLabel}
              </div>
            </div>
          </>
        ) : (
          <video
            ref={remoteVideoRef}
            autoPlay
            playsInline
            onLoadedMetadata={(e) => handleRemoteVideoDimensions(e.currentTarget)}
            onResize={(e) => handleRemoteVideoDimensions(e.currentTarget)}
            className={`h-full w-full scale-x-100 transition-opacity duration-200 ${
              effectiveRemoteFit === "contain" ? "bg-slate-950 object-contain" : "object-cover"
            } ${hasRemoteStream ? "opacity-100" : "opacity-0"}`}
          />
        )}

        {!hasRemoteStream && (
          <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center px-6 text-center">
            <div className="flex h-20 w-20 items-center justify-center rounded-3xl border border-[#1E1B4B]/10 bg-white/90 shadow-[0_18px_40px_-14px_rgba(30,27,75,0.22)] backdrop-blur-md">
              <KayodLogo variant="badge" size="lg" showWordmark={false} />
            </div>
            <p className="mt-5 text-base font-bold text-[#1E1B4B]">
              {peerLeft
                ? `${remotePeerLabel} left the room`
                : `Waiting for ${isHost ? "applicant" : "interviewer"}...`}
            </p>
            <p className="mt-1.5 max-w-sm text-xs text-slate-500">
              {peerLeft
                ? "The room is still active. They can rejoin anytime while the session is open."
                : "Your camera and microphone are ready. The call will connect automatically."}
            </p>
          </div>
        )}

        <div
          className={`absolute right-4 top-4 sm:right-6 sm:top-6 z-20 overflow-hidden rounded-2xl border-2 border-white bg-[#EDE9F9] shadow-xl ring-1 ring-[#1E1B4B]/10 ${
            localOrientation === "portrait"
              ? "w-28 aspect-[3/4] sm:w-36"
              : "w-40 aspect-video sm:w-56"
          }`}
        >
          <video
            ref={localVideoRef}
            autoPlay
            playsInline
            muted
            onLoadedMetadata={(e) => handleLocalVideoDimensions(e.currentTarget)}
            onResize={(e) => handleLocalVideoDimensions(e.currentTarget)}
            className={`h-full w-full object-cover ${shouldMirrorLocalPip ? "-scale-x-100" : "scale-x-100"} ${isCameraOff || !hasVideo ? "hidden" : ""}`}
          />
          {(isCameraOff || !hasVideo) && (
            <div className="flex h-full w-full flex-col items-center justify-center gap-1.5 bg-[#EDE9F9] text-[#1E1B4B]/70">
              <VideoOff className="h-6 w-6" />
              <span className="text-[11px] font-semibold">Camera off</span>
            </div>
          )}
        </div>

        <div className="absolute left-4 top-4 sm:left-6 sm:top-6 z-20 flex items-center gap-2 rounded-full border border-[#1E1B4B]/10 bg-white/90 px-3.5 py-1.5 text-xs font-semibold text-[#1E1B4B] shadow-md backdrop-blur-xl">
          <span className={`h-2 w-2 rounded-full ${peerLeft ? "bg-amber-500" : connection.color} ${connectionState === "connecting" ? "animate-pulse" : ""}`} />
          <span>{peerLeft ? `${remotePeerLabel} left` : connection.label}</span>
          {overtimeSeconds !== null ? (
            <span className="ml-1 rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-bold text-amber-900">
              Overtime +{formatMmSs(overtimeSeconds)}
            </span>
          ) : remainingSeconds !== null && remainingSeconds > 0 ? (
            <span className="ml-1 rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-bold text-slate-700">
              {formatMmSs(remainingSeconds)}
            </span>
          ) : null}
          {isRemoteSharing && (
            <span className="ml-1 rounded-full bg-[#1E1B4B] px-2 py-0.5 text-[10px] font-bold text-white">
              Screen sharing
            </span>
          )}
        </div>

        {isHR && !isSidePanelCollapsed && (
          <div className="absolute bottom-24 right-4 sm:right-6 z-20 max-h-[70vh] w-[calc(100vw-2rem)] max-w-sm overflow-y-auto space-y-3 rounded-2xl border border-white/60 bg-white/95 p-4 text-slate-900 shadow-2xl backdrop-blur-xl sm:w-96">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-bold uppercase tracking-[0.12em] text-[#1C1A4E]">
                Interview Notes &amp; Rating
              </span>
              <button
                type="button"
                onClick={() => setIsSidePanelCollapsed(true)}
                aria-label="Minimize Interview Notes"
                className="rounded-lg p-1 text-slate-500 hover:bg-slate-200/70 hover:text-slate-800"
              >
                <Minimize2 className="h-3.5 w-3.5" />
              </button>
            </div>

            <UnifiedInterviewNotes
              interviewId={interviewId}
              value={notes}
              onChange={setNotes}
              compact
              label="Notes"
              interviewType={interviewType}
              candidateName={candidateName ?? undefined}
              jobTitle={jobTitle ?? undefined}
              placeholder="Add notes or dictate during the interview..."
              onAiMinutesGenerated={(minutes) => setAiMinutes(minutes)}
              onConfirmComplete={() => void handleConfirmCompleteInterview()}
              isConfirmingComplete={isCompletingInterview}
            />

            <div className="flex items-center gap-2">
              {(["poor", "avg", "excel"] as const).map((rating) => (
                <button
                  key={rating}
                  type="button"
                  onClick={() => setEvaluation(rating)}
                  className={`rounded-full border px-3 py-1.5 text-xs font-semibold transition-all ${evaluation === rating ? "border-[#1C1A4E] bg-[#1C1A4E] text-white" : "border-slate-200 bg-white/90 text-slate-700 hover:bg-[#1C1A4E] hover:text-white"}`}
                >
                  {rating === "avg" ? "AVG" : rating.toUpperCase()}
                </button>
              ))}
            </div>
          </div>
        )}

        {isSupervisorTechnical && !isSidePanelCollapsed && (
          <div className="absolute bottom-24 right-4 sm:right-6 z-20 max-h-[70vh] w-[calc(100vw-2rem)] max-w-sm space-y-2.5 overflow-y-auto rounded-2xl border border-white/60 bg-white/95 p-4 text-slate-900 shadow-2xl backdrop-blur-xl sm:w-96">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1 rounded-xl bg-slate-100 p-1">
                <button
                  type="button"
                  onClick={() => setDrawerTab("primary")}
                  className={`rounded-lg px-2.5 py-1 text-[11px] font-bold transition-colors ${
                    drawerTab === "primary"
                      ? "bg-[#1C1A4E] text-white"
                      : "text-slate-600 hover:text-slate-900"
                  }`}
                >
                  1–5 Scorecard
                </button>
                <button
                  type="button"
                  onClick={() => setDrawerTab("ai_minutes")}
                  className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-bold transition-colors ${
                    drawerTab === "ai_minutes"
                      ? "bg-[#1C1A4E] text-white"
                      : "text-slate-600 hover:text-slate-900"
                  }`}
                >
                  <Sparkles className="h-3 w-3" />
                  <span>AI Minutes</span>
                </button>
              </div>
              <div className="flex items-center gap-1.5">
                <span className="rounded-full bg-[#1C1A4E] px-2.5 py-0.5 text-[11px] font-bold text-white">
                  {computeOverallScore(techScores).toFixed(1)} / 5
                </span>
                <button
                  type="button"
                  onClick={() => setIsSidePanelCollapsed(true)}
                  aria-label="Minimize Technical Scorecard"
                  className="rounded-lg p-1 text-slate-500 hover:bg-slate-200/70 hover:text-slate-800"
                >
                  <Minimize2 className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>

            {drawerTab === "primary" ? (
              <form onSubmit={handleSaveTechnicalScorecard} className="space-y-2.5">
                <div className="grid grid-cols-2 gap-2">
                  {SCORECARD_DIMENSIONS.map((dim) => (
                    <div key={dim.key} className="rounded-xl border border-slate-200 bg-white/80 p-2">
                      <p className="text-[11px] font-semibold text-slate-800">{dim.label}</p>
                      <div className="mt-1 flex items-center gap-1">
                        {[1, 2, 3, 4, 5].map((n) => (
                          <button
                            key={n}
                            type="button"
                            disabled={scorecardLocked}
                            onClick={() => setTechScores((prev) => ({ ...prev, [dim.key]: n }))}
                            className={`h-6 w-6 rounded-md text-[11px] font-bold transition-colors ${techScores[dim.key] === n
                                ? "bg-[#1C1A4E] text-white"
                                : "bg-slate-100 text-slate-600 hover:bg-slate-200"
                              } disabled:opacity-50`}
                          >
                            {n}
                          </button>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>

                <div className="grid grid-cols-2 gap-1.5">
                  {SCORECARD_RECOMMENDATIONS.map((rec) => (
                    <button
                      key={rec.value}
                      type="button"
                      disabled={scorecardLocked}
                      onClick={() => setTechRecommendation(rec.value)}
                      className={`rounded-lg border px-2 py-1 text-[11px] font-semibold transition-colors ${techRecommendation === rec.value
                          ? "border-[#1C1A4E] bg-[#1C1A4E] text-white"
                          : "border-slate-200 bg-white text-slate-700"
                        } disabled:opacity-50`}
                    >
                      {rec.label}
                    </button>
                  ))}
                </div>

                <textarea
                  value={techNotes}
                  disabled={scorecardLocked}
                  onChange={(event) => setTechNotes(event.target.value)}
                  className="h-20 w-full resize-none rounded-xl border border-slate-200 bg-white/80 p-2.5 text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#1C1A4E]/30 disabled:opacity-60"
                  placeholder="Technical strengths, problem solving & role fit notes..."
                />

                {scorecardSavedMsg ? (
                  <p className="text-[11px] font-semibold text-emerald-700">{scorecardSavedMsg}</p>
                ) : null}

                <button
                  type="submit"
                  disabled={isSavingScorecard || scorecardLocked}
                  className="w-full rounded-xl bg-[#1C1A4E] px-3 py-2 text-xs font-semibold text-white hover:bg-[#2a276e] disabled:opacity-50"
                >
                  {scorecardLocked
                    ? "Scorecard Locked"
                    : isSavingScorecard
                      ? "Submitting..."
                      : "Submit Technical Scorecard"}
                </button>
              </form>
            ) : (
              <div className="space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={toggleSpeechCapture}
                    disabled={!speechSupported}
                    className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-semibold transition-colors ${
                      isListeningSpeech
                        ? "border-rose-300 bg-rose-50 text-rose-700"
                        : "border-slate-200 bg-white text-[#1C1A4E] hover:bg-slate-50"
                    } disabled:opacity-50`}
                  >
                    {isListeningSpeech ? (
                      <>
                        <span className="h-2 w-2 animate-pulse rounded-full bg-rose-600" />
                        <span>Stop Speech Capture</span>
                      </>
                    ) : (
                      <>
                        <Mic className="h-3.5 w-3.5" />
                        <span>Live Speech-to-Text</span>
                      </>
                    )}
                  </button>
                  {!speechSupported ? (
                    <span className="text-[10px] text-amber-700">Manual notes mode</span>
                  ) : null}
                </div>

                <textarea
                  value={interimTranscript ? `${aiTranscript}${aiTranscript ? " " : ""}${interimTranscript}` : aiTranscript}
                  onChange={(e) => setAiTranscript(e.target.value)}
                  className="h-24 w-full resize-none rounded-xl border border-slate-200 bg-white p-2.5 text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#1C1A4E]/30"
                  placeholder="Spoken discussion will appear here, or type/paste transcript notes..."
                />

                <button
                  type="button"
                  onClick={() => void handleGenerateAiMinutes()}
                  disabled={isGeneratingMinutes}
                  className="inline-flex w-full items-center justify-center gap-1.5 rounded-xl bg-[#1C1A4E] px-3 py-2 text-xs font-semibold text-white transition-colors hover:bg-[#15133D] disabled:opacity-50"
                >
                  {isGeneratingMinutes ? (
                    <>
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      <span>Generating Minutes...</span>
                    </>
                  ) : (
                    <>
                      <Sparkles className="h-3.5 w-3.5" />
                      <span>Generate AI Minutes</span>
                    </>
                  )}
                </button>

                {aiMinutes ? (
                  <div className="space-y-2 rounded-xl border border-indigo-100 bg-[#F7F5F0]/70 p-3 text-xs">
                    <div>
                      <p className="text-[10px] font-bold uppercase tracking-wider text-slate-500">Summary</p>
                      <p className="mt-0.5 text-slate-800">{aiMinutes.summary}</p>
                    </div>
                    {aiMinutes.key_discussion_points.length > 0 ? (
                      <div>
                        <p className="text-[10px] font-bold uppercase tracking-wider text-slate-500">Key Points</p>
                        <ul className="mt-0.5 list-disc space-y-0.5 pl-4 text-slate-700">
                          {aiMinutes.key_discussion_points.map((pt, i) => (
                            <li key={i}>{pt}</li>
                          ))}
                        </ul>
                      </div>
                    ) : null}
                    {aiMinutes.candidate_strengths.length > 0 ? (
                      <div>
                        <p className="text-[10px] font-bold uppercase tracking-wider text-emerald-700">Strengths</p>
                        <ul className="mt-0.5 list-disc space-y-0.5 pl-4 text-slate-700">
                          {aiMinutes.candidate_strengths.map((st, i) => (
                            <li key={i}>{st}</li>
                          ))}
                        </ul>
                      </div>
                    ) : null}
                    {aiMinutes.red_flags.length > 0 ? (
                      <div>
                        <p className="text-[10px] font-bold uppercase tracking-wider text-amber-800">Red Flags</p>
                        <ul className="mt-0.5 list-disc space-y-0.5 pl-4 text-amber-900">
                          {aiMinutes.red_flags.map((rf, i) => (
                            <li key={i}>{rf}</li>
                          ))}
                        </ul>
                      </div>
                    ) : null}
                    {aiMinutes.recommended_next_steps ? (
                      <div>
                        <p className="text-[10px] font-bold uppercase tracking-wider text-[#1C1A4E]">Next Steps</p>
                        <p className="mt-0.5 text-slate-800">{aiMinutes.recommended_next_steps}</p>
                      </div>
                    ) : null}
                    <button
                      type="button"
                      onClick={handleInsertMinutesIntoNotes}
                      className="inline-flex w-full items-center justify-center gap-1.5 rounded-xl border border-[#1C1A4E] bg-white px-3 py-1.5 text-xs font-semibold text-[#1C1A4E] transition-colors hover:bg-indigo-50"
                    >
                      <FileText className="h-3.5 w-3.5" />
                      <span>Insert into Evaluation Notes</span>
                    </button>
                  </div>
                ) : null}
              </div>
            )}
          </div>
        )}

        <div className="absolute inset-x-0 bottom-0 z-30 flex justify-center px-3 pb-[max(1rem,env(safe-area-inset-bottom))] pointer-events-none">
          <div className="pointer-events-auto flex items-center gap-3 rounded-full border border-white/60 bg-white/85 px-4 py-2.5 shadow-2xl backdrop-blur-xl sm:gap-4 sm:px-6 sm:py-3">
            <button
              type="button"
              onClick={toggleMute}
              title={isMuted ? "Unmute microphone" : "Mute microphone"}
              aria-label={isMuted ? "Unmute microphone" : "Mute microphone"}
              className="rounded-full border border-slate-200/60 bg-slate-100/90 p-3 text-slate-800 transition-all hover:bg-slate-200"
            >
              {isMuted ? <MicOff size={20} /> : <Mic size={20} />}
            </button>
            <button
              type="button"
              onClick={toggleCamera}
              title={isCameraOff ? "Turn camera on" : "Turn camera off"}
              aria-label={isCameraOff ? "Turn camera on" : "Turn camera off"}
              className="rounded-full border border-slate-200/60 bg-slate-100/90 p-3 text-slate-800 transition-all hover:bg-slate-200"
            >
              {isCameraOff ? <VideoOff size={20} /> : <Video size={20} />}
            </button>
            <button
              type="button"
              onClick={() => void toggleScreenShare()}
              title={isSharing ? "Stop sharing screen" : "Share screen"}
              aria-label={isSharing ? "Stop sharing screen" : "Share screen"}
              className={`rounded-full border p-3 transition-all ${isSharing
                ? "border-purple-500 bg-purple-600 text-white hover:bg-purple-700"
                : "border-slate-200/60 bg-slate-100/90 text-slate-800 hover:bg-slate-200"
                }`}
            >
              {isSharing ? <MonitorOff size={20} /> : <MonitorUp size={20} />}
            </button>
            <button
              type="button"
              onClick={toggleRemoteFit}
              title={effectiveRemoteFit === "contain" ? "Fill screen (crop)" : "Fit entire video"}
              aria-label={effectiveRemoteFit === "contain" ? "Switch to Fill" : "Switch to Fit"}
              className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-2.5 text-xs font-semibold transition-all ${
                effectiveRemoteFit === "contain"
                  ? "border-[#1E1B4B]/20 bg-[#ECEAF9] text-[#1E1B4B] hover:bg-indigo-100"
                  : "border-slate-200/60 bg-slate-100/90 text-slate-800 hover:bg-slate-200"
              }`}
            >
              {effectiveRemoteFit === "contain" ? <Expand size={16} /> : <Shrink size={16} />}
              <span className="hidden sm:inline">{effectiveRemoteFit === "contain" ? "Fit" : "Fill"}</span>
            </button>
            <button
              type="button"
              onClick={() => void handleEndCall()}
              disabled={isEnding}
              title="End call"
              aria-label="End call"
              className="rounded-full bg-rose-600 p-3 text-white shadow-lg transition-all hover:bg-rose-700 disabled:cursor-not-allowed disabled:opacity-60"
            >
              <PhoneOff size={20} />
            </button>
          </div>
        </div>

        {/* Bottom-left: Remote peer label */}
        {!(hasRemoteScreenStream && isRemoteSharing) ? (
          <div className="absolute bottom-24 left-4 sm:bottom-6 sm:left-6 z-20 max-w-[calc(100vw-6rem)]">
            <div className="truncate rounded-full border border-[#1E1B4B]/10 bg-white/90 px-4 py-2 text-xs font-semibold text-[#1E1B4B] shadow-md backdrop-blur-xl">
              {remotePeerLabel}
            </div>
          </div>
        ) : null}

        {/* Bottom-right: Circular minimized Scorecard / HR Notes trigger */}
        {(isHR || isSupervisorTechnical) && isSidePanelCollapsed ? (
          <div className="absolute bottom-24 right-4 sm:bottom-6 sm:right-6 z-20">
            <button
              type="button"
              onClick={() => setIsSidePanelCollapsed(false)}
              title={isSupervisorTechnical ? "Open Technical Scorecard" : "Open Interview Notes"}
              aria-label={isSupervisorTechnical ? "Open Technical Scorecard" : "Open Interview Notes"}
              className="relative flex h-12 w-12 items-center justify-center rounded-full bg-[#1E1B4B] text-white shadow-xl ring-4 ring-white/85 transition-transform hover:scale-105 hover:bg-[#2a2666]"
            >
              {isSupervisorTechnical ? (
                <ClipboardCheck className="h-5 w-5" />
              ) : (
                <FileText className="h-5 w-5" />
              )}
              {isSupervisorTechnical ? (
                <span className="absolute -right-1 -top-1 rounded-full border border-white bg-[#EDE9F9] px-1.5 py-0.5 text-[9px] font-bold leading-none text-[#1E1B4B] shadow-xs">
                  {computeOverallScore(techScores).toFixed(1)}
                </span>
              ) : null}
            </button>
          </div>
        ) : null}
      </div>
    </div>
  );
}