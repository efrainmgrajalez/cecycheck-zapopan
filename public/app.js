let groups = [];
let sessions = [];
let activeSessionId = null;
let pollInterval = null;
let lastRenderedToken = null;
let teacherLat = null;
let teacherLng = null;

async function api(url, opts = {}) {
  const res = await fetch(url, {
    headers: { "Content-Type": "application/json" },
    ...opts,
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || "Error en la solicitud");
  return data;
}

document.querySelectorAll(".tab-btn").forEach((b) => {
  b.addEventListener("click", () => {
    const tab = b.dataset.tab;
    document.querySelectorAll(".tab-btn").forEach((x) => x.classList.toggle("active", x === b));
    ["lista", "grupos", "reportes"].forEach((t) => {
      document.getElementById("tab-" + t).classList.toggle("hidden", t !== tab);
    });
    if (tab === "reportes") renderReportPreview();
  });
});

document.getElementById("useGps").addEventListener("change", (e) => {
  document.getElementById("gpsBox").classList.toggle("hidden", !e.target.checked);
});

document.getElementById("btnGetGps").addEventListener("click", () => {
  const st = document.getElementById("gpsStatus");
  st.textContent = "Obteniendo ubicación...";
  navigator.geolocation.getCurrentPosition(
    (pos) => {
      teacherLat = pos.coords.latitude;
      teacherLng = pos.coords.longitude;
      st.textContent = `Ubicación lista (${teacherLat.toFixed(5)}, ${teacherLng.toFixed(5)})`;
    },
    (err) => {
      st.textContent = "No se pudo obtener ubicación: " + err.message;
    },
    { enableHighAccuracy: true, timeout: 10000 }
  );
});

async function refreshGroups() {
  const data = await api("/api/groups");
  groups = data.groups || [];
  sessions = data.sessions || [];

  const sesSel = document.getElementById("sesGroup");
  const repSel = document.getElementById("repGroup");
  sesSel.innerHTML = "";
  repSel.innerHTML = "";
  groups.forEach((g) => {
    sesSel.add(new Option(`${g.name} (${g.students.length} alumnos)`, g.id));
    repSel.add(new Option(`${g.name} (${g.students.length} alumnos)`, g.id));
  });

  const listEl = document.getElementById("groupsList");
  listEl.innerHTML = groups.length
    ? groups
        .map(
          (g) => `<div style="display:flex;justify-content:space-between;align-items:center;padding:10px 0;border-bottom:1px solid var(--border);">
            <div><strong>${escapeHtml(g.name)}</strong><div class="muted">${g.students.length} alumnos</div></div>
            <button class="btn btn-outline" onclick="deleteGroup('${g.id}')">Eliminar</button>
          </div>`
        )
        .join("")
    : '<p class="muted">No hay grupos registrados todavía.</p>';

  const openSes = sessions.find((s) => s.status === "open");
  if (openSes) {
    activeSessionId = openSes.id;
    startPolling();
  }
}

window.deleteGroup = async function (id) {
  if (!confirm("¿Eliminar este grupo y su historial?")) return;
  await api(`/api/groups/${encodeURIComponent(id)}`, { method: "DELETE" });
  await refreshGroups();
};

document.getElementById("btnCreateGroup").addEventListener("click", async () => {
  const name = document.getElementById("grpName").value.trim();
  const raw = document.getElementById("grpStudents").value.trim();
  const msg = document.getElementById("grpMsg");
  if (!name || !raw) {
    msg.textContent = "Ingresa el nombre del grupo y al menos un alumno.";
    return;
  }
  const students = raw
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
    .map((l, idx) => {
      const parts = l.split(/[,;\t]/);
      return parts.length >= 2
        ? { matricula: parts[0].trim(), name: parts.slice(1).join(" ").trim() }
        : { matricula: String(idx + 1).padStart(4, "0"), name: l };
    });
  await api("/api/groups", { method: "POST", body: JSON.stringify({ name, students }) });
  document.getElementById("grpName").value = "";
  document.getElementById("grpStudents").value = "";
  msg.textContent = `Grupo "${name}" guardado con ${students.length} alumnos.`;
  await refreshGroups();
});

document.getElementById("btnStartSession").addEventListener("click", async () => {
  const groupId = document.getElementById("sesGroup").value;
  const keyword = document.getElementById("sesKeyword").value.trim();
  const rotationSeconds = parseInt(document.getElementById("sesRot").value, 10);
  const useGps = document.getElementById("useGps").checked;
  const radiusMeters = parseInt(document.getElementById("gpsRadius").value, 10);
  const msg = document.getElementById("sesMsg");
  msg.textContent = "";

  if (useGps && (teacherLat === null || teacherLng === null)) {
    msg.textContent = "Primero captura tu ubicación actual o desmarca la opción GPS.";
    return;
  }
  try {
    const res = await api("/api/sessions/start", {
      method: "POST",
      body: JSON.stringify({
        groupId,
        keyword,
        rotationSeconds,
        lat: useGps ? teacherLat : null,
        lng: useGps ? teacherLng : null,
        radiusMeters,
      }),
    });
    activeSessionId = res.session.id;
    lastRenderedToken = null;
    startPolling();
  } catch (err) {
    msg.textContent = err.message;
  }
});

document.getElementById("btnStopSession").addEventListener("click", async () => {
  if (!activeSessionId) return;
  await api("/api/sessions/stop", { method: "POST", body: JSON.stringify({ sessionId: activeSessionId }) });
  stopPolling();
  document.getElementById("sesBadge").textContent = "Cerrado";
  document.getElementById("sesBadge").className = "badge badge-closed";
  document.getElementById("btnStopSession").classList.add("hidden");
  document.getElementById("btnStartSession").classList.remove("hidden");
  document.getElementById("qrActiveBox").classList.add("hidden");
  document.getElementById("qrPlaceholder").classList.remove("hidden");
  activeSessionId = null;
  await refreshGroups();
});

function startPolling() {
  stopPolling();
  updateSessionStatus();
  pollInterval = setInterval(updateSessionStatus, 2000);
}
function stopPolling() {
  if (pollInterval) clearInterval(pollInterval);
  pollInterval = null;
}

async function updateSessionStatus() {
  if (!activeSessionId) return;
  const data = await api(`/api/sessions/status?sessionId=${encodeURIComponent(activeSessionId)}`);
  const ses = data.session;
  if (ses.status !== "open") { stopPolling(); return; }

  document.getElementById("sesBadge").textContent = "Abierto";
  document.getElementById("sesBadge").className = "badge badge-open";
  document.getElementById("btnStartSession").classList.add("hidden");
  document.getElementById("btnStopSession").classList.remove("hidden");
  document.getElementById("qrPlaceholder").classList.add("hidden");
  document.getElementById("qrActiveBox").classList.remove("hidden");
  document.getElementById("showKeyword").textContent = ses.keyword;
  document.getElementById("qrModeText").innerHTML =
    ses.rotation_seconds === 0
      ? '<span style="color:var(--success);">QR fijo (sesión abierta)</span>'
      : `Cambia en: <span style="color:var(--primary);">${data.secondsLeft}</span>s`;

  const checkinUrl = `${window.location.origin}/checkin?s=${encodeURIComponent(ses.id)}&t=${encodeURIComponent(ses.current_token)}`;
  const linkEl = document.getElementById("directCheckinLink");
  linkEl.href = checkinUrl;
  linkEl.textContent = checkinUrl;

  if (lastRenderedToken !== ses.current_token) {
    lastRenderedToken = ses.current_token;
    window.renderQRCode(document.getElementById("qrCanvas"), checkinUrl, 260);
  }

  const records = ses.records || [];
  document.getElementById("liveCount").textContent = `${records.length} / ${data.totalStudents}`;
  const tbody = document.getElementById("liveTableBody");
  tbody.innerHTML = records.length
    ? records
        .map(
          (r, i) =>
            `<tr><td>${i + 1}</td><td>${escapeHtml(r.matricula)}</td><td>${escapeHtml(r.name)}</td><td>${escapeHtml(r.checked_at)}</td><td>${r.distance_meters !== null ? r.distance_meters + " m" : "-"}</td></tr>`
        )
        .join("")
    : '<tr><td colspan="5" class="muted">Esperando registros de alumnos...</td></tr>';
}

document.getElementById("repGroup").addEventListener("change", renderReportPreview);
document.getElementById("btnDownloadCsv").addEventListener("click", () => {
  const gid = document.getElementById("repGroup").value;
  if (gid) window.location.href = `/api/export?groupId=${encodeURIComponent(gid)}`;
});

async function renderReportPreview() {
  await refreshGroups();
  const gid = document.getElementById("repGroup").value;
  const group = groups.find((g) => g.id === gid);
  const container = document.getElementById("reportPreview");
  if (!group) { container.innerHTML = '<p class="muted">Selecciona un grupo.</p>'; return; }
  const grpSessions = sessions.filter((s) => s.group_id === gid);
  if (!grpSessions.length) { container.innerHTML = '<p class="muted">Este grupo aún no tiene pases de lista.</p>'; return; }

  let html = "<table><thead><tr><th>Matrícula</th><th>Nombre</th>";
  grpSessions.forEach((s) => { html += `<th>${escapeHtml(s.created_at_label)}</th>`; });
  html += "<th>Asistencias</th><th>Faltas</th><th>%</th></tr></thead><tbody>";

  group.students.forEach((st) => {
    let asist = 0, faltas = 0, cols = "";
    grpSessions.forEach((s) => {
      const ok = (s.records || []).some((r) => r.matricula === st.matricula);
      if (ok) { asist++; cols += '<td style="color:var(--success);font-weight:600;">Asistió</td>'; }
      else { faltas++; cols += '<td style="color:var(--danger);">Falta</td>'; }
    });
    const tot = asist + faltas;
    const pct = tot > 0 ? Math.round((asist / tot) * 100) + "%" : "0%";
    html += `<tr><td>${escapeHtml(st.matricula)}</td><td>${escapeHtml(st.name)}</td>${cols}<td><strong>${asist}</strong></td><td>${faltas}</td><td>${pct}</td></tr>`;
  });
  container.innerHTML = html + "</tbody></table>";
}

function escapeHtml(str) {
  return String(str).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

refreshGroups();
