from __future__ import annotations


def render_mobile_mic_html(pairing_id: str, token: str, lecture_title: str) -> str:
    safe_title = (
        (lecture_title or "Classroom Audio Session")
        .replace("&", "&amp;")
        .replace("<", "&lt;")
        .replace(">", "&gt;")
    )
    safe_pid = pairing_id.replace('"', "")
    safe_tok = token.replace('"', "")
    return f"""<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no" />
  <title>LIVECLASS AI — Wireless Phone Microphone</title>
  <style>
    :root {{
      --blush: #FFF0F5;
      --tearose: #F4C2C2;
      --rosegold: #B76E79;
      --radical: #FF355E;
      --beige: #C8AD7F;
      --ink: #1E232F;
      --muted: #525866;
    }}
    * {{ box-sizing: border-box; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; }}
    body {{
      margin: 0;
      min-height: 100vh;
      background: linear-gradient(180deg, #FFFFFF 0%, var(--blush) 100%);
      color: var(--ink);
      display: flex;
      flex-direction: column;
      align-items: center;
      padding: 18px 16px 28px;
    }}
    .shell {{
      width: 100%;
      max-width: 440px;
      background: #FFFFFF;
      border: 1.5px solid var(--tearose);
      border-radius: 24px;
      padding: 20px;
      box-shadow: 0 12px 32px rgba(183, 110, 121, 0.12);
    }}
    .brand {{
      display: flex;
      align-items: center;
      justify-content: space-between;
      border-bottom: 1px solid #F7D8E0;
      padding-bottom: 12px;
      margin-bottom: 14px;
    }}
    .logo {{ font-weight: 800; font-size: 16px; letter-spacing: 0.04em; color: var(--rosegold); }}
    .badge {{
      display: inline-flex;
      align-items: center;
      gap: 6px;
      border-radius: 999px;
      padding: 5px 11px;
      font-size: 12px;
      font-weight: 600;
      border: 1px solid var(--tearose);
      background: var(--blush);
      color: var(--ink);
    }}
    .dot {{ width: 8px; height: 8px; border-radius: 50%; background: var(--rosegold); }}
    .dot.live {{ background: var(--radical); animation: pulse 1.2s infinite; }}
    .dot.ok {{ background: #10B981; }}
    @keyframes pulse {{ 0%,100% {{ opacity: 1; }} 50% {{ opacity: 0.35; }} }}
    h1 {{ font-size: 18px; margin: 4px 0 4px; color: var(--ink); }}
    .sub {{ font-size: 12px; color: var(--muted); margin: 0 0 14px; }}
    .card {{
      background: var(--blush);
      border: 1px solid var(--tearose);
      border-radius: 16px;
      padding: 13px;
      margin-bottom: 12px;
    }}
    .row {{ display: flex; justify-content: space-between; align-items: center; font-size: 12px; margin-bottom: 6px; }}
    .row:last-child {{ margin-bottom: 0; }}
    .label {{ color: var(--muted); font-weight: 500; }}
    .val {{ font-weight: 700; color: var(--ink); }}
    .meter-wrap {{
      height: 14px;
      width: 100%;
      background: #FFFFFF;
      border: 1px solid var(--tearose);
      border-radius: 999px;
      overflow: hidden;
      margin-top: 6px;
    }}
    .meter-bar {{
      height: 100%;
      width: 0%;
      background: linear-gradient(90deg, var(--rosegold), var(--radical));
      transition: width 80ms linear;
    }}
    .btn-primary {{
      width: 100%;
      border: none;
      border-radius: 20px;
      padding: 20px 18px;
      font-size: 18px;
      font-weight: 800;
      color: #FFFFFF;
      background: var(--rosegold);
      box-shadow: 0 8px 20px rgba(183, 110, 121, 0.25);
      cursor: pointer;
      margin-top: 8px;
      touch-action: manipulation;
    }}
    .btn-primary.active {{
      background: var(--radical);
      box-shadow: 0 8px 22px rgba(255, 53, 94, 0.3);
    }}
    .btn-primary:disabled {{ opacity: 0.45; cursor: not-allowed; }}
    .btn-secondary {{
      width: 100%;
      border: 1.5px solid var(--tearose);
      background: #FFFFFF;
      color: var(--ink);
      border-radius: 16px;
      padding: 13px;
      font-size: 14px;
      font-weight: 700;
      margin-top: 10px;
      cursor: pointer;
    }}
    .alert {{
      display: none;
      margin-top: 12px;
      border-radius: 14px;
      padding: 11px 12px;
      font-size: 12px;
      line-height: 1.45;
      background: #FEF2F2;
      border: 1px solid #FECACA;
      color: #991B1B;
    }}
    .note {{
      margin-top: 12px;
      font-size: 11px;
      color: var(--muted);
      text-align: center;
      line-height: 1.45;
    }}
  </style>
</head>
<body>
  <div class="shell">
    <div class="brand">
      <span class="logo">LIVECLASS AI</span>
      <span class="badge"><span id="connDot" class="dot"></span><span id="connText">Connecting...</span></span>
    </div>

    <h1>Wireless Teacher Microphone</h1>
    <p class="sub">Session: <strong id="lectureTitle">{safe_title}</strong></p>

    <div class="card">
      <div class="row">
        <span class="label">Teacher Verification</span>
        <span id="verifyStatus" class="val">Waiting for audio</span>
      </div>
      <div class="row">
        <span class="label">Connection Quality</span>
        <span id="qualityText" class="val">Checking...</span>
      </div>
      <div class="row">
        <span class="label">Streaming Latency</span>
        <span id="latencyText" class="val">-- ms</span>
      </div>
      <div class="row" style="margin-top:8px;">
        <span class="label">Microphone Level</span>
        <span id="levelPct" class="val">0%</span>
      </div>
      <div class="meter-wrap"><div id="meterBar" class="meter-bar"></div></div>
    </div>

    <button id="toggleBtn" class="btn-primary" type="button">Start Microphone</button>
    <button id="permBtn" class="btn-secondary" type="button" style="display:none;">Grant Microphone Permission</button>

    <div id="alertBox" class="alert"></div>
    <p class="note">
      Streamed over local Wi-Fi directly into LIVECLASS AI Teacher Verification.
      Raw recordings are not stored on your phone.
    </p>
  </div>

  <script>
    (function() {{
      const PID = "{safe_pid}";
      const TOKEN = "{safe_tok}";
      const connDot = document.getElementById("connDot");
      const connText = document.getElementById("connText");
      const verifyStatus = document.getElementById("verifyStatus");
      const qualityText = document.getElementById("qualityText");
      const latencyText = document.getElementById("latencyText");
      const meterBar = document.getElementById("meterBar");
      const levelPct = document.getElementById("levelPct");
      const toggleBtn = document.getElementById("toggleBtn");
      const permBtn = document.getElementById("permBtn");
      const alertBox = document.getElementById("alertBox");
      const lectureTitleEl = document.getElementById("lectureTitle");

      let ws = null;
      let pc = null;
      let stream = null;
      let audioCtx = null;
      let fallbackProc = null;
      let wakeLock = null;
      let micActive = false;
      let closedByTeacher = false;
      let reconnectAttempt = 0;
      let pingTimer = null;
      let lastPingTs = 0;
      let currentLatency = 0;
      let usingFallback = false;

      const VERIFY_LABELS = {{
        registered_teacher_verified: "Registered teacher verified",
        teacher_detected: "Teacher detected",
        verifying_speaker: "Verifying speaker...",
        unregistered_voice_ignored: "Unregistered voice ignored",
        no_teacher_speech: "No teacher speech detected",
        verification_unavailable: "Verification unavailable",
        manual_fallback_active: "Manual fallback active",
      }};

      function showError(msg) {{
        alertBox.style.display = msg ? "block" : "none";
        alertBox.textContent = msg || "";
      }}

      function setConnState(cls, text) {{
        connDot.className = "dot " + cls;
        connText.textContent = text;
      }}

      async function requestWakeLock() {{
        try {{
          if ("wakeLock" in navigator && !wakeLock) {{
            wakeLock = await navigator.wakeLock.request("screen");
            wakeLock.addEventListener("release", () => {{ wakeLock = null; }});
          }}
        }} catch (_) {{}}
      }}

      function downsample16k(input, origSr) {{
        if (origSr === 16000) return input;
        const ratio = origSr / 16000;
        const len = Math.max(1, Math.round(input.length / ratio));
        const out = new Float32Array(len);
        for (let i = 0; i < len; i++) {{
          out[i] = input[Math.min(input.length - 1, Math.floor(i * ratio))];
        }}
        return out;
      }}

      function applyServerState(st) {{
        if (!st) return;
        if (st.lecture_title) lectureTitleEl.textContent = st.lecture_title;
        if (st.verification_status && VERIFY_LABELS[st.verification_status]) {{
          verifyStatus.textContent = VERIFY_LABELS[st.verification_status];
        }}
        if (typeof st.latency_ms === "number" && st.latency_ms > 0) {{
          latencyText.textContent = Math.round(st.latency_ms) + " ms";
        }}
        if (st.connection_quality) {{
          qualityText.textContent = st.connection_quality.toUpperCase() + (st.transport && st.transport !== "idle" ? " (" + st.transport + ")" : "");
        }}
      }}

      async function authenticateAndConnect() {{
        if (closedByTeacher) return;
        try {{
          const resp = await fetch("/api/wireless-mic/public/" + encodeURIComponent(PID) + "/authenticate", {{
            method: "POST",
            headers: {{ "Content-Type": "application/json" }},
            body: JSON.stringify({{ token: TOKEN }}),
          }});
          if (!resp.ok) {{
            const err = await resp.json().catch(() => ({{}}));
            showError(err.detail || "Pairing session expired or unauthorized. Rescan QR code on laptop.");
            setConnState("", "Unauthorized");
            toggleBtn.disabled = true;
            return;
          }}
          const st = await resp.json();
          applyServerState(st);
          openSignalingSocket();
        }} catch (e) {{
          scheduleReconnect("Cannot reach LIVECLASS AI desktop on Wi-Fi. Retrying...");
        }}
      }}

      function scheduleReconnect(reason) {{
        if (closedByTeacher) return;
        setConnState("", "Reconnecting...");
        if (reason) showError(reason);
        reconnectAttempt = Math.min(reconnectAttempt + 1, 5);
        setTimeout(() => authenticateAndConnect(), 1000 * Math.pow(1.6, reconnectAttempt - 1));
      }}

      function openSignalingSocket() {{
        if (ws && ws.readyState === WebSocket.OPEN) return;
        const wsProto = location.protocol === "https:" ? "wss:" : "ws:";
        const url = wsProto + "//" + location.host + "/ws/wireless-mic/" + encodeURIComponent(PID) + "?role=phone&token=" + encodeURIComponent(TOKEN);
        ws = new WebSocket(url);

        ws.onopen = () => {{
          reconnectAttempt = 0;
          showError("");
          setConnState("ok", micActive ? "Streaming Live" : "Connected");
          if (micActive && stream) startWebRTCPeer();
          clearInterval(pingTimer);
          pingTimer = setInterval(() => {{
            if (ws && ws.readyState === WebSocket.OPEN) {{
              lastPingTs = performance.now();
              ws.send(JSON.stringify({{ type: "ping", client_latency_ms: currentLatency, mic_active: micActive }}));
            }}
          }}, 2500);
        }};

        ws.onmessage = async (ev) => {{
          try {{
            const msg = JSON.parse(ev.data);
            if (msg.type === "pong" && lastPingTs) {{
              currentLatency = Math.round(performance.now() - lastPingTs);
              latencyText.textContent = currentLatency + " ms";
            }} else if (msg.type === "status_update") {{
              applyServerState(msg.state);
            }} else if (msg.type === "answer" && pc && msg.sdp) {{
              await pc.setRemoteDescription(new RTCSessionDescription(msg.sdp));
            }} else if (msg.type === "ice_candidate" && pc && msg.candidate) {{
              await pc.addIceCandidate(new RTCIceCandidate(msg.candidate)).catch(() => {{}});
            }} else if (msg.type === "disconnected_by_teacher") {{
              closedByTeacher = true;
              stopMic();
              setConnState("", "Disconnected");
              showError("Disconnected from desktop LIVECLASS AI session.");
              toggleBtn.disabled = true;
            }}
          }} catch (_) {{}}
        }};

        ws.onclose = () => {{
          clearInterval(pingTimer);
          if (!closedByTeacher) scheduleReconnect("Wi-Fi connection interrupted. Reconnecting...");
        }};
      }}

      async function startWebRTCPeer() {{
        if (!stream || !ws || ws.readyState !== WebSocket.OPEN) return;
        if (pc) {{
          try {{ pc.close(); }} catch (_) {{}}
        }}
        usingFallback = false;
        pc = new RTCPeerConnection({{
          iceServers: [{{ urls: "stun:stun.l.google.com:19302" }}],
        }});

        stream.getTracks().forEach((track) => pc.addTrack(track, stream));

        pc.onicecandidate = (ev) => {{
          if (ev.candidate && ws && ws.readyState === WebSocket.OPEN) {{
            ws.send(JSON.stringify({{ type: "ice_candidate", candidate: ev.candidate }}));
          }}
        }};

        pc.oniceconnectionstatechange = () => {{
          const st = pc ? pc.iceConnectionState : "closed";
          if (st === "connected" || st === "completed") {{
            setConnState("live", "Streaming (WebRTC)");
            qualityText.textContent = "GOOD (WebRTC)";
            ws?.send(JSON.stringify({{ type: "mic_state", mic_active: true, transport: "webrtc" }}));
          }} else if (st === "failed") {{
            // Graceful fallback to encrypted WebSocket PCM16 streaming if router blocks UDP WebRTC
            usingFallback = true;
            setConnState("live", "Streaming (Wi-Fi WS)");
            qualityText.textContent = "FAIR (WS Fallback)";
            ws?.send(JSON.stringify({{ type: "mic_state", mic_active: true, transport: "ws-fallback" }}));
          }}
        }};

        const offer = await pc.createOffer({{ offerToReceiveAudio: false }});
        await pc.setLocalDescription(offer);
        ws.send(JSON.stringify({{ type: "offer", sdp: pc.localDescription }}));
      }}

      async function startMic() {{
        showError("");
        if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {{
          showError("Browser blocked microphone access on this page. Ensure you accepted the local HTTPS certificate prompt.");
          return;
        }}
        try {{
          stream = await navigator.mediaDevices.getUserMedia({{
            audio: {{
              echoCancellation: true,
              noiseSuppression: true,
              autoGainControl: true,
              channelCount: 1,
            }},
          }});
          permBtn.style.display = "none";
          await requestWakeLock();

          audioCtx = new (window.AudioContext || window.webkitAudioContext)();
          const src = audioCtx.createMediaStreamSource(stream);
          fallbackProc = audioCtx.createScriptProcessor(4096, 1, 1);
          let meterTick = 0;

          fallbackProc.onaudioprocess = (ev) => {{
            if (!micActive) return;
            const buf = ev.inputBuffer.getChannelData(0);
            let sum = 0;
            for (let i = 0; i < buf.length; i++) sum += buf[i] * buf[i];
            const rms = Math.sqrt(sum / buf.length);
            const pct = Math.min(100, Math.round(rms * 550));
            meterBar.style.width = pct + "%";
            levelPct.textContent = pct + "%";

            if (++meterTick % 4 === 0 && ws && ws.readyState === WebSocket.OPEN) {{
              ws.send(JSON.stringify({{ type: "audio_level", level: Math.min(1, rms * 6) }}));
            }}

            if (usingFallback && ws && ws.readyState === WebSocket.OPEN) {{
              const down = downsample16k(buf, audioCtx.sampleRate);
              const pcm = new Int16Array(down.length);
              for (let i = 0; i < down.length; i++) {{
                const s = Math.max(-1, Math.min(1, down[i]));
                pcm[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
              }}
              let bin = "";
              const bytes = new Uint8Array(pcm.buffer);
              for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
              ws.send(JSON.stringify({{ type: "pcm16_frame", sr: 16000, data_b64: btoa(bin) }}));
            }}
          }};
          src.connect(fallbackProc);
          fallbackProc.connect(audioCtx.destination);

          micActive = true;
          toggleBtn.textContent = "Stop Microphone";
          toggleBtn.classList.add("active");
          setConnState("live", "Connecting WebRTC...");
          ws?.send(JSON.stringify({{ type: "mic_state", mic_active: true, transport: "webrtc" }}));
          await startWebRTCPeer();
        }} catch (err) {{
          permBtn.style.display = "block";
          showError("Microphone permission denied or unavailable: " + (err && err.message ? err.message : err));
        }}
      }}

      function stopMic() {{
        micActive = false;
        usingFallback = false;
        try {{ fallbackProc?.disconnect(); }} catch (_) {{}}
        try {{ audioCtx?.close(); }} catch (_) {{}}
        stream?.getTracks().forEach((t) => t.stop());
        try {{ pc?.close(); }} catch (_) {{}}
        fallbackProc = null;
        audioCtx = null;
        stream = null;
        pc = null;
        meterBar.style.width = "0%";
        levelPct.textContent = "0%";
        toggleBtn.textContent = "Start Microphone";
        toggleBtn.classList.remove("active");
        if (!closedByTeacher) setConnState("ok", "Connected");
        if (ws && ws.readyState === WebSocket.OPEN) {{
          ws.send(JSON.stringify({{ type: "mic_state", mic_active: false, transport: "idle" }}));
        }}
      }}

      toggleBtn.addEventListener("click", () => {{
        if (micActive) stopMic();
        else startMic();
      }});
      permBtn.addEventListener("click", () => startMic());

      document.addEventListener("visibilitychange", () => {{
        if (!document.hidden && (!ws || ws.readyState !== WebSocket.OPEN)) {{
          authenticateAndConnect();
        }}
        if (!document.hidden && micActive) {{
          requestWakeLock();
        }}
      }});

      authenticateAndConnect();
    }})();
  </script>
</body>
</html>
"""
