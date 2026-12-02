/* ═══════════════════════════════════════════════════════════════
   Marketing Calendar – Admin  (admin.js)
   ═══════════════════════════════════════════════════════════════ */

// ── Constants ──
const SOLUTIONS = ["AI Business Solutions","Cloud and AI Platforms","Security","All CSAs"];
const ALL_CSAS = "All CSAs";
const SELECTABLE_SOLUTIONS = SOLUTIONS.filter(sol=>sol!==ALL_CSAS);
const SOLUTION_LABEL = {
  "AI Business Solutions":"Copilot","Cloud and AI Platforms":"Cloud & AI",
  "Security":"Security","All CSAs":"Multi-Solution",
};
const SOLUTION_COLOR = {
  "AI Business Solutions":"var(--sol-ai-business)","Cloud and AI Platforms":"var(--sol-cloud-ai)",
  "Security":"var(--sol-security)","All CSAs":"var(--sol-all-csas)",
};
const SOLUTION_HEX = {
  "AI Business Solutions":"#c26a3a","Cloud and AI Platforms":"#3d9e77",
  "Security":"#3563b0","All CSAs":"#8545c4",
};

// ── State ──
const DEFAULT_SETTINGS = { pat:"", owner:"Uhjinee", repo:"marketing-calendar-public", path:"marketing-events.json" };
let settings = { ...DEFAULT_SETTINGS };
let editBase = null;
let baseVerified = false;
let loading = false;
let publishing = false;
let dataRevision = 0;
let loadSequence = 0;
let allEvents = [];
let highlights = [];
let onDemand = [];
let quickLinks = [];
let currentDate = new Date();
let activeFilters = new Set(SELECTABLE_SOLUTIONS);
let showAllSolutions = true;
let dirty = false;           // unsaved changes

// ── DOM refs ──
const $ = id => document.getElementById(id);

function loadSettings(){
  try { const s=JSON.parse(localStorage.getItem("mcal_admin_settings")); if(s) settings={...DEFAULT_SETTINGS,...s}; } catch(e){}
  settings.pat = sanitizePat(settings.pat).pat; // 이전에 잘못 저장된 값 정리
  $("inputPAT").value = settings.pat||"";
  $("inputOwner").value = settings.owner||"";
  $("inputRepo").value = settings.repo||"";
  $("inputPath").value = settings.path||"";
}

function saveSettings(){
  readSettingsFromInputs();
  localStorage.setItem("mcal_admin_settings", JSON.stringify(settings));
  toast("설정이 저장되었습니다","success");
}

// 입력창의 현재 값을 즉시 반영한다 ("설정 저장"을 누르지 않아도 게시가 동작하도록)
function readSettingsFromInputs(){
  const { pat } = sanitizePat($("inputPAT").value);
  if($("inputPAT").value !== pat) $("inputPAT").value = pat; // 정리된 값 되돌려주기
  settings.pat = pat;
  Object.assign(settings, targetFromInputs());
  updatePublishState();
  return settings;
}

function targetFromInputs(){
  return Object.fromEntries(["owner","repo","path"].map(key=>[
    key, $("input"+key[0].toUpperCase()+key.slice(1)).value.trim() || DEFAULT_SETTINGS[key],
  ]));
}

function sameTarget(a,b){
  return !!a && !!b && ["owner","repo","path"].every(key=>a[key]===b[key]);
}

function sameVersion(a,b){
  return sameTarget(a,b) && a.branch===b.branch && a.sha===b.sha;
}

function repoEndpoint(target){ return `/repos/${encodeURIComponent(target.owner)}/${encodeURIComponent(target.repo)}`; }
function contentEndpoint(target,ref){
  return `${repoEndpoint(target)}/contents/${encodeURIComponent(target.path)}${ref ? "?ref="+encodeURIComponent(ref) : ""}`;
}

function publishIssue(){
  if(publishing) return "게시 중입니다. 추가 편집은 다음 게시를 위해 보관됩니다.";
  if(loading) return "원격 데이터를 불러오는 동안에는 게시할 수 없습니다.";
  if(!editBase || !baseVerified) return "게시 기준을 확인할 수 없습니다. 편집본이 있으면 내보낸 뒤, GitHub에서 불러온 내용과 비교해 주세요.";
  if(!sameTarget(editBase,targetFromInputs())) return "저장 대상이 변경되었습니다. 해당 대상의 데이터를 먼저 불러와 주세요.";
  return "";
}

function updatePublishState(){
  const issue = publishIssue();
  $("btnPublish").disabled = !!issue;
  $("publishConfirm").disabled = !!issue;
  $("btnLoadFromGH").disabled = loading || publishing;
  $("publishStatus").textContent = issue;
  $("publishStatus").classList.toggle("hidden",!issue);
}

function guardPublish(){
  const issue = publishIssue();
  if(!issue) return true;
  toast(issue,"error");
  $("settingsStatus").textContent = "⚠️ "+issue;
  $("settingsPanel").classList.remove("hidden");
  return false;
}

// 붙여넣기 과정에서 섞여 들어간 공백·제로폭 문자 등을 제거한다.
// 이런 문자가 남아 있으면 fetch가 Authorization 헤더를 만들지 못하고 즉시 예외를 던진다.
function sanitizePat(raw){
  const pat = String(raw||"")
    .replace(/[\s\u00a0\u200b-\u200d\ufeff]/g, "")  // 공백 / 제로폭 / BOM
    .replace(/^["'`]+|["'`]+$/g, "")                 // 감싸는 따옴표
    .replace(/^Bearer/i, "");                        // 실수로 함께 복사한 접두어
  const bad = [...pat].filter(c => { const n=c.charCodeAt(0); return n<0x21 || n>0x7e; });
  return { pat, bad };
}

// 게시/연결 테스트 전에 PAT가 헤더로 쓸 수 있는 형태인지 검사한다
function validatePat(){
  const { pat, bad } = sanitizePat(settings.pat);
  if(!pat) return "GitHub PAT를 입력해주세요";
  if(bad.length){
    const codes = [...new Set(bad.map(c=>"U+"+c.charCodeAt(0).toString(16).toUpperCase().padStart(4,"0")))].slice(0,5).join(", ");
    return `PAT에 토큰이 아닌 문자가 포함되어 있습니다 (${codes}). 한글이나 보이지 않는 문자가 섞여 있지 않은지 확인하고, GitHub에서 발급한 토큰(ghp_… 또는 github_pat_…)을 다시 붙여넣어 주세요.`;
  }
  if(!/^(ghp_|github_pat_|gho_|ghu_|ghs_)/.test(pat)){
    return "PAT 형식이 올바르지 않습니다. GitHub에서 발급한 토큰은 ghp_ 또는 github_pat_ 로 시작합니다.";
  }
  return null;
}

// ── Toast ──
let toastTimer;
function toast(msg, type="info"){
  const el=$("toast");
  el.textContent=msg;
  el.className="toast "+type;
  clearTimeout(toastTimer);
  toastTimer=setTimeout(()=>el.classList.add("hidden"),3000);
}

// ── GitHub API ──
class GHError extends Error {
  constructor(status, body){
    super(`GitHub API ${status}: ${body}`);
    this.status = status;
    this.body = body;
  }
}

// 상태 코드를 사용자가 조치 가능한 한글 메시지로 변환한다
function ghMessage(err){
  if(!(err instanceof GHError)) return err.message || "알 수 없는 오류";
  switch(err.status){
    case 0:   return err.body;
    case 401: return "PAT가 올바르지 않거나 만료되었습니다. 새 토큰을 발급해 다시 입력해주세요.";
    case 403: return "권한이 없습니다. PAT에 Contents(쓰기) 권한이 있는지 확인해주세요. (fine-grained PAT는 해당 레포를 Repository access에 포함해야 합니다)";
    case 404: return `레포지토리 또는 파일을 찾을 수 없습니다 (${settings.owner}/${settings.repo}/${settings.path}). 경로와 PAT 권한을 확인해주세요.`;
    case 409:
    case 422: return "원격 기준과 충돌했거나 저장 요청이 거절되었습니다. 자동 덮어쓰기는 하지 않았습니다. 미게시 편집본은 보관되어 있으니 다시 불러온 내용과 비교해 주세요.";
    default: return err.message;
  }
}

async function ghFetch(endpoint, opts={}, connection=settings){
  const base = "https://api.github.com";
  const headers = { Accept:"application/vnd.github+json", ...opts.headers };
  if(connection.pat){
    const token = "Bearer "+connection.pat;
    // 헤더에 넣을 수 없는 문자가 있으면 fetch가 알아보기 힘든 예외를 던지므로 미리 걸러낸다
    if(!/^[\x20-\x7e]*$/.test(token)) throw new GHError(0, "PAT에 사용할 수 없는 문자가 포함되어 있습니다");
    headers.Authorization = token;
  }
  const res = await fetch(base+endpoint, { cache:"no-store", ...opts, headers });
  if(!res.ok){
    const body = await res.text();
    throw new GHError(res.status, body);
  }
  return res.json();
}

// 큰 JSON(수만 바이트)에서 String.fromCharCode(...bytes)가 스택 오버플로를 일으키므로 청크 단위로 인코딩한다
function toBase64Utf8(str){
  const bytes = new TextEncoder().encode(str);
  const CHUNK = 0x8000;
  let binary = "";
  for(let i=0;i<bytes.length;i+=CHUNK){
    binary += String.fromCharCode.apply(null, bytes.subarray(i, i+CHUNK));
  }
  return btoa(binary);
}

// ── Local draft (편집 내용 유실 방지) ──
const DRAFT_KEY = "mcal_admin_draft";

function saveDraft(){
  try{
    localStorage.setItem(DRAFT_KEY, JSON.stringify({
      ...calendarData(), base:editBase, savedAt: new Date().toISOString(),
    }));
  } catch(e){ console.warn("draft 저장 실패", e); }
}

function loadDraft(key=DRAFT_KEY){
  try{ return JSON.parse(localStorage.getItem(key)); } catch(e){ return null; }
}

function clearDraft(){ localStorage.removeItem(DRAFT_KEY); }

function exportDraft(){
  const draft = dirty ? {...calendarData(),base:editBase,savedAt:new Date().toISOString()}
    : loadDraft() || loadDraft(DRAFT_KEY+"_discarded");
  if(!draft){ toast("내보낼 미게시 편집본이나 이전 백업이 없습니다.","info"); return; }
  const url = URL.createObjectURL(new Blob([JSON.stringify(draft,null,2)],{type:"application/json"}));
  const link = document.createElement("a");
  link.href = url;
  link.download = "marketing-calendar-draft.json";
  link.click();
  setTimeout(()=>URL.revokeObjectURL(url),0);
  toast("편집본을 내보냈습니다. 원격 내용과 비교한 뒤 필요한 변경만 반영해 주세요.","info");
}

function applyDraft(draft){
  const loadedBase = baseVerified ? editBase : null;
  applyLoadedJson(draft);
  const base = draft.base;
  editBase = base && ["owner","repo","path","branch"].every(key=>typeof base[key]==="string" && base[key])
    && (base.sha===null || (typeof base.sha==="string" && base.sha))
    ? Object.fromEntries(["owner","repo","path","branch","sha"].map(key=>[key,base[key]])) : null;
  baseVerified = sameVersion(loadedBase,editBase);
}

async function testConnection(){
  readSettingsFromInputs();
  const status = $("settingsStatus");
  const patError = validatePat();
  if(patError){ status.textContent = "❌ "+patError; toast(patError,"error"); return; }
  const connection = {...settings};
  status.textContent = "연결 확인 중…";
  try{
    const repoData = await ghFetch(repoEndpoint(connection),{},connection);
    const perms = repoData.permissions||{};
    if(!(perms.push||perms.admin)){
      status.textContent = "⚠️ 읽기만 가능합니다 — PAT에 Contents 쓰기 권한이 필요합니다";
      toast("쓰기 권한이 없어 게시할 수 없습니다","error");
      return;
    }
    try{
      await ghFetch(contentEndpoint(connection,repoData.default_branch),{},connection);
      status.textContent = `✅ 연결 정상 — 쓰기 가능 (${connection.path}). 게시 기준은 불러오기로 확인합니다.`;
    } catch(e){
      if(e.status===404) status.textContent = `✅ 연결 정상 — 새 파일은 'GitHub에서 불러오기'에서 생성 기준을 확인해 주세요.`;
      else throw e;
    }
    toast("GitHub 연결 정상","success");
  } catch(err){
    status.textContent = "❌ 연결 실패";
    toast("연결 실패: "+ghMessage(err),"error");
    console.error(err);
  }
}

async function autoLoadPublic(){
  return loadRemoteCalendar({...settings,...targetFromInputs(),pat:""},true);
}

async function loadRemoteCalendar(connection,restoreDraft=false){
  if(publishing){ toast("게시가 끝난 후 불러와 주세요.","error"); return; }
  const sequence = ++loadSequence;
  const revision = dataRevision;
  loading = true;
  updatePublishState();
  $("settingsStatus").textContent = "불러오는 중…";
  try{
    const repoData = await ghFetch(repoEndpoint(connection),{},connection);
    if(!repoData.default_branch) throw new Error("저장소의 기본 브랜치를 확인할 수 없습니다.");
    const target = {...connection,branch:repoData.default_branch};
    let data;
    let missing = false;
    try{
      data = await ghFetch(contentEndpoint(target,target.branch),{},connection);
    } catch(err){
      if(restoreDraft || !(err instanceof GHError) || err.status!==404) throw err;
      missing = true;
    }
    if(sequence!==loadSequence || !sameTarget(target,targetFromInputs()) || revision!==dataRevision){
      throw new Error("불러오는 동안 대상이나 편집 내용이 변경되었습니다. 편집본을 보관했으니 다시 불러와 주세요.");
    }
    if(!missing){
      const json = parseGitHubJson(data);
      validateCalendarJson(json);
      if(typeof data.sha!=="string" || !data.sha) throw new Error("파일의 기준 SHA를 확인할 수 없습니다.");
      if(!restoreDraft) backupDraft();
      applyLoadedJson(json);
      editBase = {owner:target.owner,repo:target.repo,path:target.path,branch:target.branch,sha:data.sha};
      baseVerified = true;
      markClean();
      if(!restoreDraft) clearDraft();
      $("settingsStatus").textContent = `✅ ${allEvents.length}개 이벤트 로드됨`;
      toast(`${allEvents.length}개 이벤트를 불러왔습니다`,"success");
    } else {
      baseVerified = false;
      if(!confirm(`${target.owner}/${target.repo} (${target.branch})의 ${target.path} 파일이 없습니다.\n현재 편집 내용을 이 대상의 새 파일로 게시할 기준을 설정할까요?\n다른 파일이 먼저 생성되면 게시는 차단됩니다.`)) return;
      editBase = {owner:target.owner,repo:target.repo,path:target.path,branch:target.branch,sha:null};
      baseVerified = true;
      if(dirty) saveDraft();
      $("settingsStatus").textContent = "✅ 새 파일 생성 기준 확인됨 — 현재 편집 내용을 게시할 수 있습니다.";
    }
    if(restoreDraft) offerDraftRestore();
  } catch(err){
    if(sequence!==loadSequence) return;
    baseVerified = false;
    $("settingsStatus").textContent = "❌ 로드 실패";
    toast("이벤트 불러오기 실패: "+ghMessage(err),"error");
    console.error(err);
    if(restoreDraft) offerDraftRestore();
  } finally {
    if(sequence===loadSequence){
      loading = false;
      updatePublishState();
      renderAll();
    }
  }
}

function parseGitHubJson(data){
  if(!data || typeof data.content!=="string") throw new Error("원격 파일의 JSON 내용을 확인할 수 없습니다.");
  const binary = atob(data.content.replace(/\s/g,""));
  const bytes = Uint8Array.from(binary, c => c.charCodeAt(0));
  return JSON.parse(new TextDecoder("utf-8").decode(bytes));
}

function validateCalendarJson(json){
  const isObject = value=>value && typeof value==="object" && !Array.isArray(value);
  const events = Array.isArray(json) ? json : (isObject(json) ? json.events : null);
  if(!Array.isArray(events)) throw new Error("이벤트 배열 또는 events 배열이 있는 JSON이 필요합니다.");
  const validDate = value=>{
    if(typeof value!=="string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
    const date = new Date(value+"T00:00:00Z");
    return !Number.isNaN(date.getTime()) && date.toISOString().slice(0,10)===value;
  };
  events.forEach((event,index)=>{
    if(!isObject(event) || !validDate(event.startDate)
      || (event.endDate!=null && event.endDate!=="" && (!validDate(event.endDate) || event.endDate<event.startDate))
      || typeof event.solution!=="string"
      || ["id","title","location","time","registrationUrl"].some(key=>event[key]!=null && typeof event[key]!=="string")){
      throw new Error(`이벤트 ${index+1}의 날짜 또는 필드 형식이 올바르지 않습니다.`);
    }
  });
  if(!Array.isArray(json)){
    ["highlights","onDemand","quickLinks"].forEach(section=>{
      if(json[section]!==undefined && (!Array.isArray(json[section]) || json[section].some(item=>!isObject(item)))){
        throw new Error(`${section}는 항목 객체의 배열이어야 합니다.`);
      }
    });
  }
}

function calendarData(){ return {events:allEvents,highlights,onDemand,quickLinks}; }

function applyLoadedJson(json){
  validateCalendarJson(json);
  allEvents = (Array.isArray(json) ? json : (json.events||[])).map(e=>({id:e.id||uid(),...e}));
  highlights = Array.isArray(json) ? [] : (json.highlights||[]);
  onDemand   = Array.isArray(json) ? [] : (json.onDemand||[]);
  quickLinks = Array.isArray(json) ? [] : (json.quickLinks||[]);
  dataRevision++;
}

function backupDraft(){
  const draft = loadDraft();
  if(draft) localStorage.setItem(DRAFT_KEY+"_discarded",JSON.stringify(draft));
}

// 게시되지 않은 로컬 편집이 있으면 공개본으로 덮어쓰지 않고 복구 여부를 묻는다
function offerDraftRestore(){
  const draft = loadDraft();
  if(!draft || !draft.savedAt) return;
  try{ validateCalendarJson(draft); } catch(err){ toast("미게시 편집본 복구 불가: "+err.message,"error"); return; }

  // 공개본과 내용이 같으면 물어볼 필요가 없다
  const current = JSON.stringify({ events:allEvents, highlights, onDemand, quickLinks });
  const saved = JSON.stringify({
    events: draft.events||[], highlights: draft.highlights||[],
    onDemand: draft.onDemand||[], quickLinks: draft.quickLinks||[],
  });
  if(current === saved && baseVerified && sameVersion(editBase,draft.base)){ clearDraft(); return; }

  const when = new Date(draft.savedAt).toLocaleString("ko-KR");
  if(confirm(`아직 게시하지 않은 편집 내용이 있습니다 (${when}).\n복구하시겠습니까?\n\n[취소]를 누르면 공개 캘린더 내용으로 시작합니다.`)){
    applyDraft(draft);
    markDirty();
    $("settingsStatus").textContent = `✏️ 미게시 편집본 복구됨 (이벤트 ${allEvents.length}개)`+
      (baseVerified ? "" : " — 원격 기준과 다르거나 기준 정보가 없습니다. 다시 불러온 내용과 비교해야 게시할 수 있습니다.");
    toast("미게시 편집 내용을 복구했습니다","info");
  } else {
    // 실수로 거절하거나 브라우저가 dialog를 차단한 경우를 대비해 바로 지우지 않고 백업해 둔다
    try{ localStorage.setItem(DRAFT_KEY+"_discarded", JSON.stringify(draft)); } catch(e){}
    clearDraft();
  }
}

async function loadFromGitHub(){
  readSettingsFromInputs();
  if(dirty && !confirm("미게시 편집본을 백업하고 원격 기준을 확인할까요?\n파일이 있으면 불러온 내용으로 교체합니다. 이전 편집은 백업에 보관됩니다.")) return;
  return loadRemoteCalendar({...settings});
}

async function putContent(content, msg, base, connection){
  const body = { message:msg, content, branch:base.branch };
  if(base.sha) body.sha = base.sha;
  return ghFetch(contentEndpoint(base),{
    method:"PUT",
    headers:{"Content-Type":"application/json"},
    body: JSON.stringify(body),
  },connection);
}

async function publishToGitHub(){
  readSettingsFromInputs();
  if(!guardPublish()) return;
  const patError = validatePat();
  if(patError){
    toast(patError,"error");
    $("settingsStatus").textContent = "❌ "+patError;
    $("settingsPanel").classList.remove("hidden");
    return;
  }
  const jsonObj = calendarData();
  try{ validateCalendarJson(jsonObj); } catch(err){ toast("게시 불가: "+err.message,"error"); return; }
  if(jsonObj.events.length===0 && !confirm("이벤트가 0개입니다. 공개 캘린더의 모든 이벤트를 비우는 내용을 게시할까요?\n취소하면 원격 파일은 변경되지 않습니다.")) return;
  const base = {...editBase};
  const connection = {...settings};
  const revision = dataRevision;
  const jsonText = JSON.stringify(jsonObj, null, 2);
  publishing = true;
  updatePublishState();

  const btn = $("publishConfirm");
  const btnLabel = btn.textContent;
  btn.disabled = true;
  btn.textContent = "게시 중…";

  const msg = $("commitMessage").value.trim() || "캘린더 업데이트";
  try{
    const content = toBase64Utf8(jsonText);

    const repoData = await ghFetch(repoEndpoint(connection),{},connection);
    if(repoData.default_branch!==base.branch) throw new Error("기본 브랜치가 변경되었습니다. 다시 불러온 내용과 비교해 주세요.");
    const perms = repoData.permissions||{};
    if(!(perms.push||perms.admin)){
      throw new GHError(403, "no write permission");
    }

    const res = await putContent(content, msg, base, connection);
    if(!res.content?.sha || !res.commit?.sha) throw new Error("저장 응답의 버전을 확인할 수 없습니다. 다시 불러와 비교해 주세요.");
    editBase = {...base,sha:res.content.sha};
    baseVerified = true;
    const editedDuringPublish = revision!==dataRevision;
    if(editedDuringPublish) markDirty();
    else { clearDraft(); markClean(); }
    closeModal("publishModal");
    toast(editedDuringPublish ? "✅ 게시 완료. 게시 중 추가한 편집은 미게시 편집본으로 보관했습니다." : "✅ 게시 완료! 공개 사이트 반영까지 1~2분 걸릴 수 있습니다","success");
    await verifyPublished(res.commit.sha,jsonText,connection,editedDuringPublish);
  } catch(err){
    baseVerified = false;
    if(dirty) saveDraft();
    toast("게시 실패: "+ghMessage(err),"error");
    $("settingsStatus").textContent = "❌ 게시 실패 — "+ghMessage(err);
    $("settingsPanel").classList.remove("hidden");
    console.error(err);
  } finally {
    publishing = false;
    btn.textContent = btnLabel;
    updatePublishState();
  }
}

// 이벤트 수가 같아도 제목·링크가 다를 수 있으므로 저장한 커밋의 전체 내용을 대조한다.
async function verifyPublished(commitSha, expectedText, connection, editedDuringPublish){
  try{
    const data = await ghFetch(contentEndpoint(connection,commitSha),{},connection);
    const json = parseGitHubJson(data);
    if(JSON.stringify(json)!==JSON.stringify(JSON.parse(expectedText))){
      throw new Error("저장된 내용이 게시한 내용과 다릅니다");
    }
    const count = (Array.isArray(json)?json:(json.events||[])).length;
    $("settingsStatus").textContent = `✅ GitHub 저장 확인됨 (이벤트 ${count}개) — 공개 사이트는 배포 후 반영`+
      (editedDuringPublish || dirty ? " · 추가 편집은 아직 게시되지 않았습니다." : "");
  } catch(e){
    $("settingsStatus").textContent = "⚠️ 저장 요청은 성공했지만 내용 확인 실패 — "+ghMessage(e);
    console.error(e);
  }
}

// ── Helpers ──
function uid(){ return "event-"+Date.now()+"-"+Math.random().toString(36).slice(2,11); }
function pad2(n){ return String(n).padStart(2,"0"); }
function fmtISO(d){ return `${d.getFullYear()}-${pad2(d.getMonth()+1)}-${pad2(d.getDate())}`; }
function parseISO(iso){ const[y,m,d]=iso.split("-").map(Number); return new Date(y,m-1,d); }
function clampEnd(s,e){ return e&&e.trim()?e:s; }
function isInRange(day,s,e){
  const t=parseISO(day).getTime(), ts=parseISO(s).getTime(), te=parseISO(clampEnd(s,e)).getTime();
  return t>=ts&&t<=te;
}
function getPos(day,s,e){
  const end=clampEnd(s,e);
  if(s===end) return "single"; if(day===s) return "start"; if(day===end) return "end"; return "middle";
}
function calGrid(y,mi){
  const first=new Date(y,mi,1), last=new Date(y,mi+1,0);
  const start=new Date(first); start.setDate(first.getDate()-first.getDay());
  const end=new Date(last); end.setDate(last.getDate()+(6-last.getDay()));
  const days=[];
  for(let d=new Date(start);d<=end;d.setDate(d.getDate()+1))
    days.push({date:new Date(d), iso:fmtISO(d), isCurrentMonth:d.getMonth()===mi});
  return days;
}

// ── Modal helpers ──
function openModal(id){ $(id).classList.remove("hidden"); }
function closeModal(id){ $(id).classList.add("hidden"); }

// ── Render Calendar ──
function getFilteredEvents(){
  const q = ($("listSearch").value||"").trim().toLowerCase();
  return allEvents.filter(ev=>
    (showAllSolutions || ev.solution===ALL_CSAS || activeFilters.has(ev.solution)) &&
    (!q || (ev.title||"").toLowerCase().includes(q) || (ev.location||"").toLowerCase().includes(q))
  );
}

function renderCalendar(){
  $("monthTitle").textContent = `${currentDate.getFullYear()}년 ${currentDate.getMonth()+1}월`;
  const days = calGrid(currentDate.getFullYear(), currentDate.getMonth());
  const grid = $("calendarGrid");
  grid.innerHTML = "";

  const filtered = getFilteredEvents();

  days.forEach(day=>{
    const cell = document.createElement("div");
    cell.className = "day"+(day.isCurrentMonth?"":" other-month");
    cell.addEventListener("dblclick", ()=>openAddEvent(day.iso));

    const num = document.createElement("div");
    num.className = "day-number";
    num.textContent = day.date.getDate();
    cell.appendChild(num);

    const stack = document.createElement("div");
    stack.className = "events";

    filtered.filter(ev=>isInRange(day.iso, ev.startDate, ev.endDate))
      .sort((a,b)=>{
        const sa=(getPos(day.iso,a.startDate,a.endDate)==="single"||getPos(day.iso,a.startDate,a.endDate)==="start")?0:1;
        const sb=(getPos(day.iso,b.startDate,b.endDate)==="single"||getPos(day.iso,b.startDate,b.endDate)==="start")?0:1;
        return sa-sb||(b.solution==="All CSAs")-(a.solution==="All CSAs")||(a.title||"").localeCompare(b.title||"");
      })
      .forEach(ev=>{
        const pos = getPos(day.iso, ev.startDate, ev.endDate);
        const color = SOLUTION_COLOR[ev.solution]||"var(--muted)";
        if(pos==="single"||pos==="start"){
          const card = document.createElement("div");
          card.className = "event-card";
          card.style.borderLeftColor = color;
          card.addEventListener("click", e=>{ e.stopPropagation(); openEditEvent(ev); });

          const t = document.createElement("div");
          t.className = "event-title"; t.textContent = ev.title||"(Untitled)";
          card.appendChild(t);

          if(ev.location){
            const loc = document.createElement("div");
            loc.className = "event-location";
            const pin = document.createElement("span");
            pin.className = "pin"; pin.textContent = "📍";
            const locText = document.createElement("span");
            locText.textContent = ev.location;
            loc.append(pin, locText);
            card.appendChild(loc);
          }

          if(ev.registrationUrl && ev.registrationUrl.trim()){
            const links = document.createElement("div");
            links.className = "event-links";
            const a = document.createElement("a");
            a.href = ev.registrationUrl;
            a.target = "_blank";
            a.rel = "noreferrer";
            a.textContent = "등록하러 가기❯";
            a.addEventListener("click", e => e.stopPropagation());
            links.appendChild(a);
            card.appendChild(links);
          }

          stack.appendChild(card);
        } else {
          const cont = document.createElement("div");
          cont.className = "cont-card";
          cont.style.borderLeftColor = color;
          cont.addEventListener("click", e=>{ e.stopPropagation(); openEditEvent(ev); });
          const arrow = document.createElement("span");
          arrow.style.color = color; arrow.textContent = "→";
          const t = document.createElement("span");
          t.className = "cont-title"; t.style.color = color; t.textContent = ev.title;
          cont.append(arrow, t);
          stack.appendChild(cont);
        }
      });

    cell.appendChild(stack);
    grid.appendChild(cell);
  });
}

// ── Render Filters ──
function renderFilters(){
  const bar = $("filterBar");
  bar.innerHTML = "";
  $("resetFiltersBtn").classList.toggle("active", showAllSolutions);
  $("resetFiltersBtn").setAttribute("aria-pressed", String(showAllSolutions));
  $("filterStatus").textContent = showAllSolutions ? "전체 보기 중" : `솔루션 ${activeFilters.size}개 선택됨`;
  SELECTABLE_SOLUTIONS.forEach(sol=>{
    const pill = document.createElement("button");
    pill.type = "button";
    pill.className = "filter-pill";
    const label = SOLUTION_LABEL[sol]||sol;
    pill.setAttribute("aria-label", label);
    const span = document.createElement("span");
    span.className = "filter-label";
    span.textContent = label;
    pill.appendChild(span);
    const isActive = !showAllSolutions && activeFilters.has(sol);
    pill.classList.toggle("active", isActive);
    pill.setAttribute("aria-pressed", String(isActive));
    pill.style.setProperty("--filter-color", SOLUTION_COLOR[sol]);
    pill.addEventListener("click",()=>{
      const hadFocus = document.activeElement===pill;
      if(showAllSolutions){
        showAllSolutions = false;
        activeFilters = new Set([sol]);
      } else if(activeFilters.has(sol)){
        activeFilters.delete(sol);
        showAllSolutions = activeFilters.size===0;
      } else {
        activeFilters.add(sol);
      }
      if(showAllSolutions) activeFilters = new Set(SELECTABLE_SOLUTIONS);
      renderFilters(); renderCalendar(); renderEventList();
      if(hadFocus) bar.children[SELECTABLE_SOLUTIONS.indexOf(sol)].focus();
    });
    bar.appendChild(pill);
  });
}

// ── Render Event List ──
function renderEventList(){
  const tbody = $("eventTableBody");
  tbody.innerHTML = "";
  const list = getFilteredEvents();
  list.sort((a,b)=>(a.startDate||"").localeCompare(b.startDate||""));

  list.forEach(ev=>{
    const tr = document.createElement("tr");
    const hex = SOLUTION_HEX[ev.solution]||"#8b949e";
    tr.innerHTML = `
      <td>${esc(ev.title||"")}</td>
      <td><span class="sol-pill" style="background:${hex}">${esc(SOLUTION_LABEL[ev.solution]||ev.solution||"")}</span></td>
      <td>${esc(ev.startDate||"")}</td>
      <td>${esc(ev.endDate||"")}</td>
      <td>${esc(ev.location||"")}</td>
      <td class="actions"></td>
    `;
    const actions = tr.querySelector(".actions");

    const editBtn = document.createElement("button");
    editBtn.className = "btn btn-ghost btn-sm"; editBtn.textContent = "편집";
    editBtn.addEventListener("click", ()=>openEditEvent(ev));

    const delBtn = document.createElement("button");
    delBtn.className = "btn btn-danger btn-sm"; delBtn.textContent = "삭제";
    delBtn.addEventListener("click", ()=>{ if(confirm(`"${ev.title}" 삭제?`)) deleteEvent(ev.id); });

    actions.append(editBtn, delBtn);
    tbody.appendChild(tr);
  });
}

function esc(s){ const d=document.createElement("div"); d.textContent=s; return d.innerHTML; }

// ── Render Sidebar Panels (public-page style with edit controls) ──
function byDisplayOrder(items){
  return [...items].sort((a,b)=>{
    const aOrder = Number.isFinite(Number(a.displayOrder)) ? Number(a.displayOrder) : Number.MAX_SAFE_INTEGER;
    const bOrder = Number.isFinite(Number(b.displayOrder)) ? Number(b.displayOrder) : Number.MAX_SAFE_INTEGER;
    return aOrder-bOrder;
  });
}

function renderSidebarPanel(section, items, containerId){
  const container = $(containerId);
  container.innerHTML = "";
  const ordered = byDisplayOrder(items);

  if(section==="highlights"){
    ordered.forEach(item=>{
      const idx = items.indexOf(item);
      const hex = SOLUTION_HEX[item.solution]||"#6b7280";
      const card = document.createElement("div");
      card.className = "highlight-card";
      card.style.borderLeftColor = hex;
      card.addEventListener("click", ()=>openEditSidebarItem(section, idx));

      let html = `<div class="highlight-title">${esc(item.title||"(Untitled)")}</div>`;
      if(item.metaText||item.meta) html += `<div class="highlight-meta">${esc(item.metaText||item.meta)}</div>`;
      if(item.description) html += `<div class="highlight-description">${esc(item.description)}</div>`;
      if(item.url) html += `<a class="sidebar-link" href="${esc(item.url)}" target="_blank" rel="noreferrer" onclick="event.stopPropagation()">자세히 보기 ❯</a>`;
      html += `<div class="highlight-actions">
        <button class="btn btn-danger btn-sm" data-del="${idx}">삭제</button>
      </div>`;
      card.innerHTML = html;

      const delBtn = card.querySelector(`[data-del="${idx}"]`);
      if(delBtn) delBtn.addEventListener("click", e=>{
        e.stopPropagation();
        if(confirm(`"${item.title}" 삭제?`)){ getSidebarArray(section).splice(idx,1); markDirty(); renderSidebarSection(section); }
      });

      container.appendChild(card);
    });
  } else if(section==="onDemand"){
    ordered.forEach(item=>{
      const idx = items.indexOf(item);
      const row = document.createElement("div");
      row.className = "ondemand-item";
      row.addEventListener("click", ()=>openEditSidebarItem(section, idx));
      row.innerHTML = `
        <span class="ondemand-icon">▶</span>
        <div class="ondemand-copy">
          <div class="ondemand-title">${esc(item.title||"(Untitled)")}</div>
          ${item.metaText||item.meta ? `<div class="ondemand-date">${esc(item.metaText||item.meta)}</div>` : ""}
        </div>
        <div class="ondemand-actions">
          <button class="btn btn-danger btn-sm" data-del="${idx}">삭제</button>
        </div>
        <span class="ondemand-arrow">❯</span>
      `;
      const delBtn = row.querySelector(`[data-del="${idx}"]`);
      if(delBtn) delBtn.addEventListener("click", e=>{
        e.stopPropagation();
        if(confirm(`"${item.title}" 삭제?`)){ getSidebarArray(section).splice(idx,1); markDirty(); renderSidebarSection(section); }
      });
      container.appendChild(row);
    });
  } else {
    ordered.forEach(item=>{
      const idx = items.indexOf(item);
      const row = document.createElement("div");
      row.className = "quicklink-item";
      row.addEventListener("click", ()=>openEditSidebarItem(section, idx));
      row.innerHTML = `
        <span class="quicklink-icon">↗</span>
        <span class="quicklink-title">${esc(item.title||"(Untitled)")}</span>
        <div class="quicklink-actions">
          <button class="btn btn-danger btn-sm" data-del="${idx}">삭제</button>
        </div>
        <span class="quicklink-arrow">❯</span>
      `;
      const delBtn = row.querySelector(`[data-del="${idx}"]`);
      if(delBtn) delBtn.addEventListener("click", e=>{
        e.stopPropagation();
        if(confirm(`"${item.title}" 삭제?`)){ getSidebarArray(section).splice(idx,1); markDirty(); renderSidebarSection(section); }
      });
      container.appendChild(row);
    });
  }
}

function getSidebarArray(section){
  if(section==="highlights") return highlights;
  if(section==="onDemand") return onDemand;
  return quickLinks;
}

function renderSidebarSection(section){
  if(section==="highlights") renderSidebarPanel("highlights", highlights, "sidebarHighlights");
  else if(section==="onDemand") renderSidebarPanel("onDemand", onDemand, "sidebarOnDemand");
  else renderSidebarPanel("quickLinks", quickLinks, "sidebarQuickLinks");
}

// ── Event CRUD ──
function openAddEvent(defaultDate){
  $("eventModalTitle").textContent = "이벤트 추가";
  $("formEventId").value = "";
  $("formTitle").value = "";
  $("formSolution").value = "AI Business Solutions";
  $("formStartDate").value = defaultDate||fmtISO(new Date());
  $("formEndDate").value = "";
  $("formLocation").value = "";
  $("formTime").value = "";
  $("formRegUrl").value = "";
  $("eventFormDelete").classList.add("hidden");
  syncEndDateMin();
  openModal("eventModal");
}

function openEditEvent(ev){
  $("eventModalTitle").textContent = "이벤트 편집";
  $("formEventId").value = ev.id;
  $("formTitle").value = ev.title||"";
  $("formSolution").value = ev.solution||"AI Business Solutions";
  $("formStartDate").value = ev.startDate||"";
  $("formEndDate").value = ev.endDate||"";
  $("formLocation").value = ev.location||"";
  $("formTime").value = ev.time||"";
  $("formRegUrl").value = ev.registrationUrl||"";
  $("eventFormDelete").classList.remove("hidden");
  syncEndDateMin();
  openModal("eventModal");
}

// 시작일을 바꾸면 종료일 최소값을 맞추고, 종료일이 시작일보다 앞서면 시작일로 보정한다
function syncEndDateMin(){
  const start = $("formStartDate").value, endEl = $("formEndDate");
  endEl.min = start || "";
  if(start && endEl.value && endEl.value < start) endEl.value = start;
}
$("formStartDate").addEventListener("change", syncEndDateMin);

function saveEvent(){
  const start = $("formStartDate").value, end = $("formEndDate").value;
  if(start && end && end < start){
    $("formEndDate").value = start;
    toast("종료일은 시작일보다 앞설 수 없습니다. 종료일을 확인해 주세요.","error");
    return;
  }
  const id = $("formEventId").value || uid();
  const ev = {
    id,
    title: $("formTitle").value.trim(),
    solution: $("formSolution").value,
    startDate: $("formStartDate").value,
    endDate: $("formEndDate").value||"",
    location: $("formLocation").value.trim(),
    time: $("formTime").value.trim(),
    registrationUrl: $("formRegUrl").value.trim(),
  };
  const idx = allEvents.findIndex(e=>e.id===id);
  if(idx>=0) allEvents[idx]=ev; else allEvents.push(ev);
  markDirty();
  closeModal("eventModal");
  renderAll();
  toast(idx>=0?"이벤트가 수정되었습니다":"이벤트가 추가되었습니다","success");
}

function deleteEvent(id){
  allEvents = allEvents.filter(e=>e.id!==id);
  markDirty(); renderAll();
  toast("이벤트가 삭제되었습니다","info");
}

// ── Sidebar CRUD ──
function openAddSidebarItem(section){
  $("sidebarModalTitle").textContent = "항목 추가";
  $("sFormId").value = "";
  $("sFormSection").value = section;
  $("sFormTitle").value = "";
  $("sFormSolution").value = "";
  $("sFormMeta").value = "";
  $("sFormDesc").value = "";
  $("sFormUrl").value = "";
  $("sFormOrder").value = "0";
  openModal("sidebarModal");
}

function openEditSidebarItem(section, idx){
  const item = getSidebarArray(section)[idx];
  $("sidebarModalTitle").textContent = "항목 편집";
  $("sFormId").value = String(idx);
  $("sFormSection").value = section;
  $("sFormTitle").value = item.title||"";
  $("sFormSolution").value = item.solution||"";
  $("sFormMeta").value = item.metaText||item.meta||"";
  $("sFormDesc").value = item.description||"";
  $("sFormUrl").value = item.url||"";
  $("sFormOrder").value = item.displayOrder!=null?item.displayOrder:0;
  openModal("sidebarModal");
}

function saveSidebarItem(){
  const section = $("sFormSection").value;
  const arr = getSidebarArray(section);
  const idxStr = $("sFormId").value;
  const item = {
    title: $("sFormTitle").value.trim(),
    solution: $("sFormSolution").value||undefined,
    metaText: $("sFormMeta").value.trim()||undefined,
    description: $("sFormDesc").value.trim()||undefined,
    url: $("sFormUrl").value.trim()||undefined,
    displayOrder: parseInt($("sFormOrder").value)||0,
  };
  // Clean undefined keys
  Object.keys(item).forEach(k=>{ if(item[k]===undefined) delete item[k]; });

  if(idxStr!=="") arr[parseInt(idxStr)]=item; else arr.push(item);
  markDirty();
  closeModal("sidebarModal");
  renderSidebarSection(section);
  toast("항목이 저장되었습니다","success");
}

// ── Dirty tracking ──
function markDirty(){
  dataRevision++;
  dirty = true;
  $("btnPublish").textContent = "🚀 게시 (변경사항 있음)";
  $("btnPublish").style.animation = "none";
  void $("btnPublish").offsetWidth; // reflow
  saveDraft();
  updatePublishState();
}

function markClean(){
  dirty = false;
  $("btnPublish").textContent = "🚀 게시";
  updatePublishState();
}

// ── Publish flow ──
function openPublishDialog(){
  if(!guardPublish()) return;
  const note = dirty ? "" : `<br><span class="publish-note">변경사항이 없지만 현재 내용을 그대로 다시 게시할 수 있습니다.</span>`;
  $("publishStats").innerHTML = `
    📅 이벤트: <strong>${allEvents.length}</strong>개<br>
    🔥 하이라이트: <strong>${highlights.length}</strong>개<br>
    ▶ 다시보기: <strong>${onDemand.length}</strong>개<br>
    ↗ 바로가기: <strong>${quickLinks.length}</strong>개${note}
  `;
  $("commitMessage").value = "캘린더 업데이트 " + fmtISO(new Date());
  openModal("publishModal");
}

// ── Render all views ──
function renderAll(){
  renderFilters();
  renderCalendar();
  renderEventList();
  renderSidebarPanel("highlights", highlights, "sidebarHighlights");
  renderSidebarPanel("onDemand", onDemand, "sidebarOnDemand");
  renderSidebarPanel("quickLinks", quickLinks, "sidebarQuickLinks");
}

// ── View switching ──
function switchView(view){
  ["viewCalendar","viewList","viewSidebar"].forEach(id=>$(id).classList.add("hidden"));
  if(view==="calendar") $("viewCalendar").classList.remove("hidden");
  else if(view==="list"){ $("viewList").classList.remove("hidden"); renderEventList(); }
  else if(view==="sidebar") $("viewSidebar").classList.remove("hidden");

  document.querySelectorAll(".view-tabs .tab").forEach(t=>{
    t.classList.toggle("active", t.dataset.view===view);
  });
}

function switchSidebarTab(section){
  ["sidebarHighlights","sidebarOnDemand","sidebarQuickLinks"].forEach(id=>$(id).classList.add("hidden"));
  if(section==="highlights") $("sidebarHighlights").classList.remove("hidden");
  else if(section==="onDemand") $("sidebarOnDemand").classList.remove("hidden");
  else $("sidebarQuickLinks").classList.remove("hidden");

  document.querySelectorAll(".sidebar-tabs .stab").forEach(t=>{
    t.classList.toggle("active", t.dataset.section===section);
  });
}

// ── File import (drag & drop / file picker for JSON) ──
function handleFileImport(file){
  if(loading || publishing){ toast("불러오기 또는 게시가 끝난 후 JSON을 가져와 주세요.","error"); return; }
  const revision = dataRevision;
  const target = targetFromInputs();
  const reader = new FileReader();
  reader.onload = function(e){
    try{
      if(loading || publishing || revision!==dataRevision || !sameTarget(target,targetFromInputs())){
        throw new Error("파일을 읽는 동안 대상이나 편집 내용이 변경되었습니다. 다시 가져와 주세요.");
      }
      const json = JSON.parse(e.target.result);
      if(!Array.isArray(json) && Object.prototype.hasOwnProperty.call(json,"base")) applyDraft(json);
      else applyLoadedJson(json);
      markDirty(); renderAll();
      toast(`JSON 파일에서 ${allEvents.length}개 이벤트를 불러왔습니다`,"success");
    } catch(err){
      toast("JSON 가져오기 실패: "+err.message,"error");
    }
  };
  reader.onerror = ()=>toast("JSON 파일을 읽지 못했습니다.","error");
  reader.readAsText(file);
}

// ── Init ──
document.addEventListener("DOMContentLoaded", ()=>{
  loadSettings();
  updatePublishState();

  // Settings
  $("settingsToggle").addEventListener("click", ()=>$("settingsPanel").classList.toggle("hidden"));
  $("btnSaveSettings").addEventListener("click", saveSettings);
  $("btnTestConnection").addEventListener("click", testConnection);
  $("btnLoadFromGH").addEventListener("click", loadFromGitHub);
  $("btnExportDraft").addEventListener("click", exportDraft);
  ["inputOwner","inputRepo","inputPath"].forEach(id=>{
    $(id).addEventListener("input", updatePublishState);
    $(id).addEventListener("change", updatePublishState);
  });

  // 붙여넣기 직후 바로 문제를 알려준다
  $("inputPAT").addEventListener("input", ()=>{
    const el = $("inputPAT");
    const { pat } = sanitizePat(el.value);
    if(el.value !== pat) el.value = pat;
    if(!pat){ $("settingsStatus").textContent = ""; return; }
    settings.pat = pat;
    const err = validatePat();
    $("settingsStatus").textContent = err ? "⚠️ "+err : "";
  });

  // Month nav
  $("prevMonthBtn").addEventListener("click", ()=>{ currentDate=new Date(currentDate.getFullYear(),currentDate.getMonth()-1,1); renderCalendar(); });
  $("nextMonthBtn").addEventListener("click", ()=>{ currentDate=new Date(currentDate.getFullYear(),currentDate.getMonth()+1,1); renderCalendar(); });
  $("todayBtn").addEventListener("click", ()=>{ currentDate=new Date(); renderCalendar(); });

  // Sidebar add buttons
  $("btnAddHighlight").addEventListener("click", ()=>openAddSidebarItem("highlights"));
  $("btnAddOnDemand").addEventListener("click", ()=>openAddSidebarItem("onDemand"));
  $("btnAddQuickLink").addEventListener("click", ()=>openAddSidebarItem("quickLinks"));

  // Add event button
  $("btnAddEvent").addEventListener("click", ()=>openAddEvent());

  // Event form
  $("eventForm").addEventListener("submit", e=>{ e.preventDefault(); saveEvent(); });
  $("eventModalClose").addEventListener("click", ()=>closeModal("eventModal"));
  $("eventFormCancel").addEventListener("click", ()=>closeModal("eventModal"));
  $("eventFormDelete").addEventListener("click", ()=>{
    const id = $("formEventId").value;
    if(id && confirm("이 이벤트를 삭제하시겠습니까?")){
      deleteEvent(id);
      closeModal("eventModal");
    }
  });

  // Sidebar form
  $("sidebarForm").addEventListener("submit", e=>{ e.preventDefault(); saveSidebarItem(); });
  $("sidebarModalClose").addEventListener("click", ()=>closeModal("sidebarModal"));
  $("sidebarFormCancel").addEventListener("click", ()=>closeModal("sidebarModal"));

  // Publish
  $("btnPublish").addEventListener("click", openPublishDialog);
  $("publishConfirm").addEventListener("click", publishToGitHub);
  $("publishCancel").addEventListener("click", ()=>closeModal("publishModal"));
  $("publishModalClose").addEventListener("click", ()=>closeModal("publishModal"));

  // Calendar/list search and solution filters
  $("listSearch").addEventListener("input", ()=>{ renderCalendar(); renderEventList(); });
  $("resetFiltersBtn").addEventListener("click", ()=>{
    showAllSolutions = true;
    activeFilters = new Set(SELECTABLE_SOLUTIONS);
    renderFilters(); renderCalendar(); renderEventList();
  });

  // Close modals on backdrop click
  ["eventModal","sidebarModal","publishModal"].forEach(id=>{
    $(id).addEventListener("click", e=>{ if(e.target===$(id)) closeModal(id); });
  });

  // Keyboard
  document.addEventListener("keydown", e=>{
    if(e.key==="Escape"){
      ["eventModal","sidebarModal","publishModal"].forEach(id=>{
        if(!$(id).classList.contains("hidden")) closeModal(id);
      });
    }
  });

  // Drag & drop JSON import
  document.body.addEventListener("dragover", e=>{ e.preventDefault(); e.dataTransfer.dropEffect="copy"; });
  document.body.addEventListener("drop", e=>{
    e.preventDefault();
    const file = e.dataTransfer.files[0];
    if(file && file.name.endsWith(".json")) handleFileImport(file);
  });

  // Warn on unsaved changes
  window.addEventListener("beforeunload", e=>{
    if(dirty){ e.preventDefault(); e.returnValue=""; }
  });

  // Auto-load from public repo (no PAT needed for reading)
  autoLoadPublic();
});
