const express = require("express");
const path = require("path");
const crypto = require("crypto");

const app = express();
const PORT = process.env.PORT || 8080;
const SUPABASE_URL = (process.env.SUPABASE_URL || "").replace(/\/+$/, "");
const SUPABASE_KEY = process.env.SUPABASE_KEY || "";

app.use(express.json());
app.use(express.static(path.join(__dirname, "public")));

function newToken() {
  return crypto.randomBytes(6).toString("hex");
}

function nowLabel() {
  return new Date().toLocaleString("sv-SE", {
    timeZone: "America/Mexico_City",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function nowTime() {
  return new Date().toLocaleTimeString("es-MX", {
    timeZone: "America/Mexico_City",
    hour12: false,
  });
}

function haversineMeters(lat1, lon1, lat2, lon2) {
  const R = 6371000;
  const toRad = (d) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

async function sb(endpoint, opts = {}) {
  if (!SUPABASE_URL || !SUPABASE_KEY) {
    throw new Error("Faltan variables de entorno SUPABASE_URL o SUPABASE_KEY.");
  }
  const res = await fetch(`${SUPABASE_URL}/rest/v1/${endpoint}`, {
    ...opts,
    headers: {
      apikey: SUPABASE_KEY,
      Authorization: `Bearer ${SUPABASE_KEY}`,
      "Content-Type": "application/json",
      Prefer: opts.prefer || "return=representation",
      ...(opts.headers || {}),
    },
  });
  const text = await res.text();
  const data = text ? JSON.parse(text) : null;
  if (!res.ok) {
    throw new Error((data && data.message) || `Error Supabase (${res.status})`);
  }
  return data;
}

async function rotateTokenIfNeeded(session) {
  if (session.rotation_seconds === 0) return session;
  const now = Math.floor(Date.now() / 1000);
  if (now >= session.token_expires_at) {
    const updated = await sb(`sessions?id=eq.${encodeURIComponent(session.id)}`, {
      method: "PATCH",
      body: JSON.stringify({
        prev_token: session.current_token,
        prev_token_valid_until: now + 5,
        current_token: newToken(),
        token_expires_at: now + session.rotation_seconds,
      }),
    });
    return updated[0];
  }
  return session;
}

app.get("/", (req, res) => {
  res.sendFile(path.join(__dirname, "public", "index.html"));
});

app.get("/checkin", (req, res) => {
  res.sendFile(path.join(__dirname, "public", "checkin.html"));
});

app.get("/api/groups", async (req, res) => {
  try {
    const [groups, sessions, records] = await Promise.all([
      sb("groups?select=*&order=created_at.asc"),
      sb("sessions?select=*&order=created_at.asc"),
      sb("records?select=*&order=id.asc"),
    ]);
    const recBySes = {};
    for (const r of records) {
      if (!recBySes[r.session_id]) recBySes[r.session_id] = [];
      recBySes[r.session_id].push(r);
    }
    const enrichedSessions = sessions.map((s) => ({
      ...s,
      records: recBySes[s.id] || [],
    }));
    res.json({ groups, sessions: enrichedSessions });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post("/api/groups", async (req, res) => {
  try {
    const { name, students } = req.body;
    if (!name || !Array.isArray(students) || students.length === 0) {
      return res.status(400).json({ error: "Nombre del grupo y lista de alumnos requeridos." });
    }
    const created = await sb("groups", {
      method: "POST",
      body: JSON.stringify({
        id: "grp-" + newToken(),
        name: String(name).trim(),
        students,
      }),
    });
    res.status(201).json({ group: created[0] });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.delete("/api/groups/:id", async (req, res) => {
  try {
    await sb(`groups?id=eq.${encodeURIComponent(req.params.id)}`, { method: "DELETE" });
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post("/api/sessions/start", async (req, res) => {
  try {
    const { groupId, keyword, rotationSeconds, lat, lng, radiusMeters } = req.body;
    const groups = await sb(`groups?id=eq.${encodeURIComponent(groupId)}`);
    const group = groups[0];
    if (!group) return res.status(404).json({ error: "Grupo no encontrado." });
    if (!keyword || !String(keyword).trim()) {
      return res.status(400).json({ error: "Debes definir una palabra clave." });
    }

    await sb(`sessions?group_id=eq.${encodeURIComponent(groupId)}&status=eq.open`, {
      method: "PATCH",
      body: JSON.stringify({ status: "closed" }),
    });

    const rot = Number(rotationSeconds) === 0 ? 0 : Math.max(10, Number(rotationSeconds) || 0);
    const now = Math.floor(Date.now() / 1000);
    const hasGps = lat !== null && lat !== undefined && lng !== null && lng !== undefined && lat !== "" && lng !== "";

    const created = await sb("sessions", {
      method: "POST",
      body: JSON.stringify({
        id: "ses-" + newToken(),
        group_id: group.id,
        group_name: group.name,
        created_at_label: nowLabel(),
        keyword: String(keyword).trim(),
        rotation_seconds: rot,
        status: "open",
        current_token: newToken(),
        prev_token: "",
        prev_token_valid_until: 0,
        token_expires_at: now + (rot || 86400),
        lat: hasGps ? Number(lat) : null,
        lng: hasGps ? Number(lng) : null,
        radius_meters: hasGps ? Number(radiusMeters || 120) : null,
      }),
    });

    res.status(201).json({ session: created[0], totalStudents: group.students.length });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post("/api/sessions/stop", async (req, res) => {
  try {
    const { sessionId } = req.body;
    await sb(`sessions?id=eq.${encodeURIComponent(sessionId)}`, {
      method: "PATCH",
      body: JSON.stringify({ status: "closed" }),
    });
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get("/api/sessions/status", async (req, res) => {
  try {
    const sid = req.query.sessionId;
    const sessions = await sb(`sessions?id=eq.${encodeURIComponent(sid)}`);
    let session = sessions[0];
    if (!session) return res.status(404).json({ error: "Sesión no encontrada." });
    if (session.status === "open") {
      session = await rotateTokenIfNeeded(session);
    }
    const [groups, records] = await Promise.all([
      sb(`groups?id=eq.${encodeURIComponent(session.group_id)}`),
      sb(`records?session_id=eq.${encodeURIComponent(sid)}&order=id.asc`),
    ]);
    const now = Math.floor(Date.now() / 1000);
    const secondsLeft = Math.max(0, Number(session.token_expires_at) - now);
    res.json({
      session: { ...session, records },
      secondsLeft,
      totalStudents: groups[0] ? groups[0].students.length : 0,
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get("/api/sessions/public", async (req, res) => {
  try {
    const sid = req.query.sessionId;
    const sessions = await sb(`sessions?id=eq.${encodeURIComponent(sid)}`);
    const s = sessions[0];
    if (!s) return res.status(404).json({ error: "Sesión no encontrada." });
    res.json({
      groupName: s.group_name,
      status: s.status,
      requireGps: s.lat !== null && s.lng !== null,
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post("/api/checkin", async (req, res) => {
  try {
    const { sessionId, token, matricula, keyword, deviceId, lat, lng } = req.body;
    const sessions = await sb(`sessions?id=eq.${encodeURIComponent(sessionId)}`);
    let session = sessions[0];
    if (!session) return res.status(404).json({ error: "Sesión no encontrada." });
    if (session.status !== "open") {
      return res.status(403).json({ error: "El pase de lista ya fue cerrado por el docente." });
    }

    session = await rotateTokenIfNeeded(session);
    const now = Math.floor(Date.now() / 1000);
    if (session.rotation_seconds > 0) {
      const validCur = token === session.current_token && now <= session.token_expires_at;
      const validPrev = session.prev_token && token === session.prev_token && now <= session.prev_token_valid_until;
      if (!validCur && !validPrev) {
        return res.status(403).json({ error: "El código QR caducó. Escanea el actual en pantalla." });
      }
    } else if (token !== session.current_token) {
      return res.status(403).json({ error: "Código QR inválido para esta sesión." });
    }

    if (String(keyword || "").trim().toLowerCase() !== session.keyword.trim().toLowerCase()) {
      return res.status(403).json({ error: "Palabra clave incorrecta." });
    }

    let distanceMeters = null;
    if (session.lat !== null && session.lng !== null) {
      if (lat === null || lat === undefined || lng === null || lng === undefined) {
        return res.status(403).json({ error: "Debes permitir tu ubicación GPS para confirmar que estás en el salón." });
      }
      distanceMeters = Math.round(haversineMeters(session.lat, session.lng, Number(lat), Number(lng)));
      const maxR = Number(session.radius_meters || 120);
      if (distanceMeters > maxR) {
        return res.status(403).json({ error: `Estás fuera del rango del salón (${distanceMeters} m; máximo ${maxR} m).` });
      }
    }

    const groups = await sb(`groups?id=eq.${encodeURIComponent(session.group_id)}`);
    const group = groups[0];
    const matLower = String(matricula || "").trim().toLowerCase();
    const student = group.students.find((st) => String(st.matricula).trim().toLowerCase() === matLower);
    if (!student) {
      return res.status(404).json({ error: `Matrícula no encontrada en ${group.name}.` });
    }

    const existing = await sb(`records?session_id=eq.${encodeURIComponent(sessionId)}`);
    if (existing.some((r) => r.matricula.trim().toLowerCase() === matLower)) {
      return res.status(409).json({ error: "Ya registraste tu asistencia en esta clase." });
    }
    if (deviceId && existing.some((r) => r.device_id === deviceId)) {
      return res.status(409).json({ error: "Este teléfono ya registró una asistencia en esta clase." });
    }

    const timeStr = nowTime();
    await sb("records", {
      method: "POST",
      body: JSON.stringify({
        session_id: sessionId,
        matricula: student.matricula,
        name: student.name,
        device_id: deviceId || "",
        distance_meters: distanceMeters,
        checked_at: timeStr,
      }),
    });

    res.json({ ok: true, student, groupName: group.name, timestamp: timeStr });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get("/api/export", async (req, res) => {
  try {
    const gid = req.query.groupId;
    const groups = await sb(`groups?id=eq.${encodeURIComponent(gid)}`);
    const group = groups[0];
    if (!group) return res.status(404).json({ error: "Grupo no encontrado." });

    const sessions = await sb(`sessions?group_id=eq.${encodeURIComponent(gid)}&order=created_at.asc`);
    const sesIds = sessions.map((s) => s.id);
    const allRecords = sesIds.length
      ? await sb(`records?session_id=in.(${sesIds.map(encodeURIComponent).join(",")})`)
      : [];

    const esc = (v) => `"${String(v).replace(/"/g, '""')}"`;
    const headers = ["Matricula", "Nombre", ...sessions.map((s) => s.created_at_label), "Total Asistencias", "Total Faltas", "Porcentaje"];
    const lines = [headers.map(esc).join(",")];

    for (const st of group.students) {
      let asist = 0;
      let faltas = 0;
      const cols = sessions.map((s) => {
        const ok = allRecords.some((r) => r.session_id === s.id && r.matricula === st.matricula);
        if (ok) { asist++; return "Asistio"; }
        faltas++; return "Falta";
      });
      const tot = asist + faltas;
      const pct = tot > 0 ? `${Math.round((asist / tot) * 100)}%` : "0%";
      lines.push([st.matricula, st.name, ...cols, asist, faltas, pct].map(esc).join(","));
    }

    const csv = "\uFEFF" + lines.join("\r\n");
    const safe = group.name.replace(/[^a-zA-Z0-9_-]/g, "_");
    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader("Content-Disposition", `attachment; filename=Asistencia_${safe}.csv`);
    res.send(csv);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.listen(PORT, () => {
  console.log(`CECYCheck Zapopan escuchando en puerto ${PORT}`);
});
