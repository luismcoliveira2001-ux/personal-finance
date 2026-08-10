import { firebaseConfig } from "./firebase-config.js";

import {
  initializeApp
} from "https://www.gstatic.com/firebasejs/12.17.1/firebase-app.js";

import {
  getAuth,
  onAuthStateChanged,
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  signOut
} from "https://www.gstatic.com/firebasejs/12.17.1/firebase-auth.js";

import {
  getFirestore,
  collection,
  doc,
  setDoc,
  addDoc,
  updateDoc,
  deleteDoc,
  getDocs,
  writeBatch,
  onSnapshot,
  serverTimestamp
} from "https://www.gstatic.com/firebasejs/12.17.1/firebase-firestore.js";

const isConfigured = !Object.values(firebaseConfig).some(v => String(v).includes("COLOCA_AQUI"));

let app, auth, db, currentUser = null;
let unsubscribers = [];
let authMode = "login";

let state = { transactions: [], categories: [], budgets: [] };

const DEFAULT_CATEGORIES = [
  {id:"cat-salary",name:"Salário",type:"income",builtin:true},
  {id:"cat-other-income",name:"Outras receitas",type:"income",builtin:true},
  {id:"cat-supermarket",name:"Supermercado",type:"expense",builtin:true},
  {id:"cat-restaurants",name:"Restaurantes",type:"expense",builtin:true},
  {id:"cat-fuel",name:"Combustível",type:"expense",builtin:true},
  {id:"cat-house",name:"Casa",type:"expense",builtin:true},
  {id:"cat-subscriptions",name:"Subscrições",type:"expense",builtin:true},
  {id:"cat-leisure",name:"Lazer",type:"expense",builtin:true},
  {id:"cat-health",name:"Saúde",type:"expense",builtin:true},
  {id:"cat-shopping",name:"Compras",type:"expense",builtin:true},
  {id:"cat-travel",name:"Viagens",type:"expense",builtin:true},
  {id:"cat-other-expense",name:"Outros",type:"expense",builtin:true},
  {id:"cat-transfer",name:"Transferência",type:"transfer",builtin:true},
  {id:"cat-investment",name:"Investimentos",type:"transfer",builtin:true}
];

const $ = id => document.getElementById(id);
const euro = new Intl.NumberFormat("pt-PT",{style:"currency",currency:"EUR"});
const percent = new Intl.NumberFormat("pt-PT",{style:"percent",maximumFractionDigits:1});

function userRoot(){ return `users/${currentUser.uid}`; }
function col(name){ return collection(db, userRoot(), name); }
function itemDoc(name,id){ return doc(db, userRoot(), name, id); }

function showAuth(message=""){
  $("authOverlay").classList.remove("hidden");
  $("authError").textContent = message;
}
function hideAuth(){ $("authOverlay").classList.add("hidden"); $("authError").textContent=""; }

function setAuthMode(mode){
  authMode = mode;
  $("loginTab").classList.toggle("active", mode==="login");
  $("registerTab").classList.toggle("active", mode==="register");
  $("authSubmit").textContent = mode==="login" ? "Entrar" : "Criar conta";
  $("passwordInput").autocomplete = mode==="login" ? "current-password" : "new-password";
  $("authError").textContent="";
}

async function handleAuthSubmit(e){
  e.preventDefault();
  if(!isConfigured){
    $("authError").textContent="Primeiro configura firebase-config.js conforme o README.";
    return;
  }

  const email=$("emailInput").value.trim();
  const password=$("passwordInput").value;

  try{
    $("authSubmit").disabled=true;
    $("authError").textContent = authMode==="register" ? "A criar conta..." : "A iniciar sessão...";

    if(authMode==="login"){
      await signInWithEmailAndPassword(auth,email,password);
    }else{
      const credential = await createUserWithEmailAndPassword(auth,email,password);
      if(credential?.user){
        $("authError").textContent="Conta criada. A preparar a base de dados...";
      }
    }
  }catch(err){
    console.error("Firebase Authentication:", err);
    $("authError").textContent=humanAuthError(err.code);
  }finally{
    $("authSubmit").disabled=false;
  }
}

function humanAuthError(code){
  const map={
    "auth/invalid-credential":"Email ou password incorretos.",
    "auth/email-already-in-use":"Já existe uma conta com esse email. Se acabaste de tentar criar a conta, muda para “Entrar”: a conta pode já ter sido criada.",
    "auth/weak-password":"A password é demasiado fraca. Usa pelo menos 6 caracteres e respeita a política de password configurada no Firebase.",
    "auth/password-does-not-meet-requirements":"A password não cumpre a política definida no Firebase Authentication.",
    "auth/invalid-email":"O endereço de email não é válido.",
    "auth/too-many-requests":"Foram feitas demasiadas tentativas a partir desta ligação. Tenta novamente mais tarde.",
    "auth/operation-not-allowed":"O login por Email/Password não está ativado. No Firebase Console: Authentication → Sign-in method → Email/Password → Enable → Save.",
    "auth/unauthorized-domain":"Este domínio não está autorizado no Firebase Authentication. Em Authentication → Settings → Authorized domains, adiciona o domínio onde publicaste a app.",
    "auth/app-not-authorized":"Esta Web App/API key não está autorizada para este projeto Firebase. Confirma o firebase-config.js e eventuais restrições da API key.",
    "auth/invalid-api-key":"A apiKey do firebase-config.js está incorreta ou ainda contém um valor de exemplo.",
    "auth/configuration-not-found":"A configuração de Authentication deste projeto não foi encontrada. Confirma que ativaste Firebase Authentication.",
    "auth/network-request-failed":"Não foi possível contactar o Firebase. Confirma a ligação à Internet, bloqueadores de conteúdo/VPN e volta a tentar.",
    "auth/internal-error":"O Firebase devolveu um erro interno. Confirma primeiro a configuração do projeto e tenta novamente."
  };
  return map[code] || `Erro do Firebase: ${code||"desconhecido"}. Abre a consola do Chrome (F12 → Console) para ver o detalhe técnico.`;
}

function firestoreSetupMessage(err){
  const code = err?.code || "";
  if(code === "permission-denied"){
    return "A conta foi autenticada, mas o Firestore bloqueou o acesso. No Firebase Console abre Firestore Database → Rules, cola o conteúdo de firestore.rules deste projeto e carrega em Publish.";
  }
  if(code === "failed-precondition"){
    return "O Authentication funcionou, mas o Firestore ainda não está pronto. Confirma que criaste a Firestore Database no Firebase Console.";
  }
  if(code === "unavailable"){
    return "Não foi possível contactar o Firestore neste momento. Confirma a ligação à Internet e tenta novamente.";
  }
  return `A autenticação funcionou, mas não foi possível iniciar a base de dados (${code || err?.message || "erro desconhecido"}).`;
}

async function ensureDefaults(){
  const snap=await getDocs(col("categories"));
  if(!snap.empty) return;
  const batch=writeBatch(db);
  DEFAULT_CATEGORIES.forEach(c=>batch.set(itemDoc("categories",c.id),c));
  await batch.commit();
}

function startRealtimeSync(){
  stopRealtimeSync();
  $("syncStatus").textContent="A sincronizar";

  unsubscribers.push(onSnapshot(col("transactions"), snap=>{
    state.transactions=snap.docs.map(d=>({id:d.id,...d.data()})).sort((a,b)=>(b.date||"").localeCompare(a.date||""));
    renderAll();
    $("syncStatus").textContent="Sincronizado";
  }, syncError));

  unsubscribers.push(onSnapshot(col("categories"), snap=>{
    state.categories=snap.docs.map(d=>({id:d.id,...d.data()}));
    renderAll();
  }, syncError));

  unsubscribers.push(onSnapshot(col("budgets"), snap=>{
    state.budgets=snap.docs.map(d=>({id:d.id,...d.data()}));
    renderAll();
  }, syncError));
}

function stopRealtimeSync(){
  unsubscribers.forEach(fn=>fn());
  unsubscribers=[];
}
function syncError(err){
  console.error(err);
  $("syncStatus").textContent="Erro de sincronização";
}

function currentMonth(){return $("monthPicker").value}
function monthOf(d){return(d||"").slice(0,7)}
function monthTransactions(m=currentMonth()){return state.transactions.filter(t=>monthOf(t.date)===m)}
function getCategory(id){return state.categories.find(c=>c.id===id)}
function categoryName(id){return getCategory(id)?.name||"Sem categoria"}
function typeLabel(t){return t==="income"?"Receita":t==="expense"?"Despesa":"Transferência"}
function escapeHtml(s){return String(s??"").replace(/[&<>"']/g,m=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[m]))}
function formatDate(v){if(!v)return"—";const[y,m,d]=v.split("-");return`${d}/${m}/${y}`}
function emptyRow(c,m){return`<tr><td colspan="${c}" class="empty">${m}</td></tr>`}

function navTo(view){
  document.querySelectorAll(".view").forEach(v=>v.classList.remove("active"));
  document.querySelectorAll(".nav-item").forEach(v=>v.classList.remove("active"));
  $(`view-${view}`).classList.add("active");
  document.querySelector(`.nav-item[data-view="${view}"]`)?.classList.add("active");
  const t={
    dashboard:["Dashboard","Resumo das tuas finanças"],
    transactions:["Transações","Pesquisa, filtra e edita os movimentos"],
    budgets:["Orçamentos","Controla limites mensais por categoria"],
    categories:["Categorias","Organiza receitas, despesas e transferências"],
    settings:["Dados & Backup","Conta, exportação e segurança"]
  };
  $("pageTitle").textContent=t[view][0];
  $("pageSubtitle").textContent=t[view][1];
}

function renderAll(){
  if(!currentUser) return;
  populateCategorySelects();
  renderDashboard();
  renderTransactions();
  renderCategories();
  renderBudgets();
}
function renderDashboard(){
  const tx=monthTransactions();
  const income=tx.filter(t=>t.type==="income").reduce((s,t)=>s+Number(t.amount),0);
  const expense=tx.filter(t=>t.type==="expense").reduce((s,t)=>s+Number(t.amount),0);
  const savings=income-expense, rate=income>0?savings/income:0;
  $("metricIncome").textContent=euro.format(income);
  $("metricExpense").textContent=euro.format(expense);
  $("metricSavings").textContent=euro.format(savings);
  $("metricSavingsRate").textContent=percent.format(rate);

  const grouped={};
  tx.filter(t=>t.type==="expense").forEach(t=>{
    const n=categoryName(t.categoryId);
    grouped[n]=(grouped[n]||0)+Number(t.amount);
  });
  const entries=Object.entries(grouped).sort((a,b)=>b[1]-a[1]);
  const max=entries[0]?.[1]||1;
  $("categoryBars").innerHTML=entries.length?entries.map(([n,v])=>`
    <div class="bar-row">
      <div class="bar-label">${escapeHtml(n)}</div>
      <div class="bar-track"><div class="bar-fill" style="width:${Math.max(4,v/max*100)}%"></div></div>
      <div class="bar-value">${euro.format(v)}</div>
    </div>`).join(""):`<div class="empty">Ainda não tens despesas neste mês.</div>`;

  $("recentTransactions").innerHTML=tx.length?tx.slice(0,7).map(t=>transactionRowHtml(t)).join(""):emptyRow(6,"Ainda não existem movimentos.");
  drawTrendChart();
}

function transactionRowHtml(t,actions=false){
  const signed=t.type==="expense"?-Number(t.amount):Number(t.amount);
  const cls=t.type==="expense"?"negative":t.type==="income"?"positive":"";
  return`<tr>
    <td>${formatDate(t.date)}</td>
    <td>${escapeHtml(t.description)}</td>
    <td><span class="badge ${t.type}">${typeLabel(t.type)}</span></td>
    <td>${escapeHtml(categoryName(t.categoryId))}</td>
    <td>${escapeHtml(t.account||"—")}</td>
    <td class="right amount ${cls}">${euro.format(signed)}</td>
    ${actions?`<td><button class="small-btn" data-edit="${t.id}">Editar</button> <button class="small-btn" data-delete="${t.id}">Apagar</button></td>`:""}
  </tr>`;
}

function renderTransactions(){
  let tx=monthTransactions();
  const q=$("searchInput").value.trim().toLowerCase();
  const tf=$("typeFilter").value;
  const cf=$("categoryFilter").value;
  if(q)tx=tx.filter(t=>(t.description||"").toLowerCase().includes(q));
  if(tf)tx=tx.filter(t=>t.type===tf);
  if(cf)tx=tx.filter(t=>t.categoryId===cf);
  $("transactionsTable").innerHTML=tx.length?tx.map(t=>transactionRowHtml(t,true)).join(""):emptyRow(7,"Sem movimentos para estes filtros.");
}

function populateCategorySelects(){
  const filter=$("categoryFilter"),sv=filter.value;
  filter.innerHTML=`<option value="">Todas as categorias</option>`+state.categories.slice().sort((a,b)=>a.name.localeCompare(b.name)).map(c=>`<option value="${c.id}">${escapeHtml(c.name)}</option>`).join("");
  filter.value=sv;
  populateTransactionCategory();
  $("budgetCategory").innerHTML=state.categories.filter(c=>c.type==="expense").sort((a,b)=>a.name.localeCompare(b.name)).map(c=>`<option value="${c.id}">${escapeHtml(c.name)}</option>`).join("");
}

function populateTransactionCategory(){
  const typ=$("transactionType").value||"expense",cur=$("transactionCategory").value;
  const cats=state.categories.filter(c=>c.type===typ).sort((a,b)=>a.name.localeCompare(b.name));
  $("transactionCategory").innerHTML=cats.map(c=>`<option value="${c.id}">${escapeHtml(c.name)}</option>`).join("");
  if(cats.some(c=>c.id===cur))$("transactionCategory").value=cur;
}

function renderCategories(){
  $("categoryList").innerHTML=state.categories.slice().sort((a,b)=>a.type.localeCompare(b.type)||a.name.localeCompare(b.name)).map(c=>{
    const used=state.transactions.some(t=>t.categoryId===c.id);
    return`<div class="category-item">
      <div class="category-meta"><strong>${escapeHtml(c.name)}</strong><span class="badge ${c.type}">${typeLabel(c.type)}</span></div>
      <button class="small-btn" data-delete-category="${c.id}" ${used||c.builtin?"disabled":""}>Remover</button>
    </div>`;
  }).join("");
}

function renderBudgets(){
  const tx=monthTransactions().filter(t=>t.type==="expense");
  $("budgetProgress").innerHTML=state.budgets.length?state.budgets.slice().sort((a,b)=>categoryName(a.categoryId).localeCompare(categoryName(b.categoryId))).map(b=>{
    const spent=tx.filter(t=>t.categoryId===b.categoryId).reduce((s,t)=>s+Number(t.amount),0);
    const pct=Number(b.amount)>0?spent/Number(b.amount)*100:0;
    return`<div class="budget-row">
      <div class="budget-top"><strong>${escapeHtml(categoryName(b.categoryId))}</strong><span>${euro.format(spent)} / ${euro.format(Number(b.amount))}</span></div>
      <div class="progress ${pct>100?"over":""}"><div style="width:${Math.min(100,pct)}%"></div></div>
    </div>`;
  }).join(""):`<div class="empty">Ainda não definiste orçamentos.</div>`;
}

function drawTrendChart(){
  const c=$("trendChart"),ctx=c.getContext("2d"),dpr=window.devicePixelRatio||1,w=c.clientWidth||800,h=300;
  c.width=w*dpr;c.height=h*dpr;ctx.setTransform(dpr,0,0,dpr,0,0);ctx.clearRect(0,0,w,h);
  const [y,m]=currentMonth().split("-").map(Number),months=[];
  for(let i=5;i>=0;i--){const d=new Date(y,m-1-i,1);months.push({key:`${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,"0")}`,label:d.toLocaleDateString("pt-PT",{month:"short"})})}
  const data=months.map(x=>{const a=state.transactions.filter(t=>monthOf(t.date)===x.key);return{...x,income:a.filter(t=>t.type==="income").reduce((s,t)=>s+Number(t.amount),0),expense:a.filter(t=>t.type==="expense").reduce((s,t)=>s+Number(t.amount),0)}});
  const max=Math.max(1,...data.flatMap(d=>[d.income,d.expense])),pad={l:20,r:15,t:25,b:35},cw=w-pad.l-pad.r,ch=h-pad.t-pad.b;
  ctx.strokeStyle="#dfe4ec";ctx.lineWidth=1;
  for(let i=0;i<4;i++){const yy=pad.t+ch/3*i;ctx.beginPath();ctx.moveTo(pad.l,yy);ctx.lineTo(w-pad.r,yy);ctx.stroke()}
  ctx.fillStyle="#7a8491";ctx.font="12px system-ui";
  data.forEach((d,i)=>{const x=pad.l+cw/(data.length-1||1)*i;ctx.textAlign="center";ctx.fillText(d.label,x,h-12)});
  const line=(field,color)=>{ctx.strokeStyle=color;ctx.lineWidth=3;ctx.beginPath();data.forEach((d,i)=>{const x=pad.l+cw/(data.length-1||1)*i,yy=pad.t+ch-d[field]/max*ch;i?ctx.lineTo(x,yy):ctx.moveTo(x,yy)});ctx.stroke()};
  line("income","#1f8a5b");line("expense","#c23b3b");
}

function openTransactionModal(t=null){
  $("transactionForm").reset();
  $("transactionId").value=t?.id||"";
  $("modalTitle").textContent=t?"Editar transação":"Nova transação";
  $("transactionDate").value=t?.date||new Date().toISOString().slice(0,10);
  $("transactionType").value=t?.type||"expense";
  populateTransactionCategory();
  $("transactionDescription").value=t?.description||"";
  $("transactionAmount").value=t?.amount||"";
  $("transactionAccount").value=t?.account||"";
  $("transactionDestination").value=t?.destination||"";
  $("transactionNotes").value=t?.notes||"";
  if(t?.categoryId)$("transactionCategory").value=t.categoryId;
  $("transactionModal").showModal();
}

async function saveTransaction(e){
  e.preventDefault();
  const id=$("transactionId").value;
  const payload={
    date:$("transactionDate").value,
    type:$("transactionType").value,
    description:$("transactionDescription").value.trim(),
    amount:Math.abs(Number($("transactionAmount").value)),
    categoryId:$("transactionCategory").value,
    account:$("transactionAccount").value.trim(),
    destination:$("transactionDestination").value.trim(),
    notes:$("transactionNotes").value.trim(),
    updatedAt:serverTimestamp()
  };
  try{
    $("syncStatus").textContent="A guardar...";
    if(id) await updateDoc(itemDoc("transactions",id),payload);
    else await addDoc(col("transactions"),{...payload,createdAt:serverTimestamp()});
    $("transactionModal").close();
  }catch(err){alert("Erro ao guardar: "+err.message)}
}

function parseCsv(text){
  const lines=text.replace(/\r/g,"").split("\n").filter(Boolean);if(lines.length<2)return[];
  const sep=(lines[0].match(/;/g)||[]).length>=(lines[0].match(/,/g)||[]).length?";":",";
  const split=line=>{const o=[];let cur="",q=false;for(let i=0;i<line.length;i++){const ch=line[i];if(ch==='"'){if(q&&line[i+1]==='"'){cur+='"';i++}else q=!q}else if(ch===sep&&!q){o.push(cur.trim());cur=""}else cur+=ch}o.push(cur.trim());return o};
  const headers=split(lines[0]).map(h=>h.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g,""));const idx=n=>headers.findIndex(h=>n.includes(h));
  const iDate=idx(["data","date"]),iDesc=idx(["descricao","description","movimento"]),iAmount=idx(["valor","amount","montante"]),iType=idx(["tipo","type"]),iCat=idx(["categoria","category"]),iAcc=idx(["conta","account"]);
  if(iDate<0||iDesc<0||iAmount<0)throw new Error("O CSV precisa das colunas Data, Descrição e Valor.");
  return lines.slice(1).map(line=>{
    const r=split(line);let a=String(r[iAmount]||"").replace(/\s/g,"").replace(/[€$£]/g,"");
    if(a.includes(",")&&a.includes("."))a=a.lastIndexOf(",")>a.lastIndexOf(".")?a.replace(/\./g,"").replace(",","."):a.replace(/,/g,"");else a=a.replace(",",".");
    const n=Number(a);let typ=(r[iType]||"").toLowerCase();
    if(typ==="receita")typ="income";else if(typ==="despesa")typ="expense";else if(typ.startsWith("transfer"))typ="transfer";
    if(!["income","expense","transfer"].includes(typ))typ=n<0?"expense":"income";
    const catText=iCat>=0?r[iCat]||"":"";
    const cat=state.categories.find(c=>c.type===typ&&c.name.toLowerCase()===catText.toLowerCase())||state.categories.find(c=>c.type===typ);
    return{date:normalizeDate(r[iDate]),type:typ,description:r[iDesc]||"",amount:Math.abs(n||0),categoryId:cat?.id||"",account:iAcc>=0?r[iAcc]||"":"",destination:"",notes:"Importado de CSV"};
  }).filter(x=>x.date&&x.description);
}
function normalizeDate(v){const s=(v||"").trim();if(/^\d{4}-\d{2}-\d{2}$/.test(s))return s;const m=s.match(/^(\d{1,2})[\/.-](\d{1,2})[\/.-](\d{4})$/);if(m)return`${m[3]}-${m[2].padStart(2,"0")}-${m[1].padStart(2,"0")}`;const d=new Date(s);return isNaN(d)?"":d.toISOString().slice(0,10)}
function csvEscape(v){return`"${String(v??"").replace(/"/g,'""')}"`}
function download(name,content,type){const b=new Blob([content],{type}),u=URL.createObjectURL(b),a=document.createElement("a");a.href=u;a.download=name;document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(u),1000)}
function exportCsv(){
  const rows=[["Data","Descrição","Tipo","Categoria","Conta","Conta destino","Valor","Notas"]];
  state.transactions.slice().sort((a,b)=>a.date.localeCompare(b.date)).forEach(t=>rows.push([t.date,t.description,typeLabel(t.type),categoryName(t.categoryId),t.account||"",t.destination||"",Number(t.amount).toFixed(2).replace(".",","),t.notes||""]));
  download(`transacoes-${new Date().toISOString().slice(0,10)}.csv`,"\uFEFF"+rows.map(r=>r.map(csvEscape).join(";")).join("\n"),"text/csv;charset=utf-8");
}
function exportBackup(){
  const payload={version:3,exportedAt:new Date().toISOString(),transactions:state.transactions.map(cleanFirestore),categories:state.categories.map(cleanFirestore),budgets:state.budgets.map(cleanFirestore)};
  download(`personal-finance-backup-${new Date().toISOString().slice(0,10)}.json`,JSON.stringify(payload,null,2),"application/json");
}
function cleanFirestore(obj){
  const copy={...obj};
  delete copy.createdAt; delete copy.updatedAt;
  return copy;
}

async function importBackup(file){
  const data=JSON.parse(await file.text());
  if(!Array.isArray(data.transactions)||!Array.isArray(data.categories)||!Array.isArray(data.budgets))throw new Error("Backup inválido.");
  if(!confirm("Isto vai substituir os dados atuais. Continuar?"))return;
  await deleteCollectionDocs("transactions");
  await deleteCollectionDocs("categories");
  await deleteCollectionDocs("budgets");

  let batch=writeBatch(db),count=0;
  const flush=async()=>{if(count){await batch.commit();batch=writeBatch(db);count=0}};
  for(const c of data.categories){const{id,...rest}=c;batch.set(itemDoc("categories",id),rest);if(++count>=400)await flush()}
  for(const t of data.transactions){const{id,...rest}=t;batch.set(itemDoc("transactions",id),{...rest,createdAt:serverTimestamp(),updatedAt:serverTimestamp()});if(++count>=400)await flush()}
  for(const b of data.budgets){const{id,...rest}=b;batch.set(itemDoc("budgets",id),rest);if(++count>=400)await flush()}
  await flush();
}

async function deleteCollectionDocs(name){
  const snap=await getDocs(col(name));
  let batch=writeBatch(db),count=0;
  for(const d of snap.docs){batch.delete(d.ref);if(++count>=400){await batch.commit();batch=writeBatch(db);count=0}}
  if(count)await batch.commit();
}

function bindEvents(){
  $("loginTab").addEventListener("click",()=>setAuthMode("login"));
  $("registerTab").addEventListener("click",()=>setAuthMode("register"));
  $("authForm").addEventListener("submit",handleAuthSubmit);

  document.querySelectorAll(".nav-item").forEach(b=>b.addEventListener("click",()=>navTo(b.dataset.view)));
  document.querySelectorAll("[data-jump]").forEach(b=>b.addEventListener("click",()=>navTo(b.dataset.jump)));
  $("monthPicker").addEventListener("change",renderAll);
  $("openAddModal").addEventListener("click",()=>openTransactionModal());
  $("closeModal").addEventListener("click",()=>$("transactionModal").close());
  $("cancelModal").addEventListener("click",()=>$("transactionModal").close());
  $("transactionType").addEventListener("change",populateTransactionCategory);
  $("transactionForm").addEventListener("submit",saveTransaction);

  ["searchInput","typeFilter","categoryFilter"].forEach(id=>$(id).addEventListener("input",renderTransactions));

  $("transactionsTable").addEventListener("click",async e=>{
    const edit=e.target.dataset.edit, del=e.target.dataset.delete;
    if(edit){const t=state.transactions.find(x=>x.id===edit);if(t)openTransactionModal(t)}
    if(del&&confirm("Apagar esta transação?"))await deleteDoc(itemDoc("transactions",del));
  });

  $("categoryForm").addEventListener("submit",async e=>{
    e.preventDefault();
    const name=$("categoryName").value.trim(),type=$("categoryType").value;
    if(state.categories.some(c=>c.name.toLowerCase()===name.toLowerCase()&&c.type===type)){alert("Essa categoria já existe.");return}
    await addDoc(col("categories"),{name,type,builtin:false});
    e.target.reset();
  });

  $("categoryList").addEventListener("click",async e=>{
    const id=e.target.dataset.deleteCategory;
    if(id&&!e.target.disabled&&confirm("Remover esta categoria?"))await deleteDoc(itemDoc("categories",id));
  });

  $("budgetForm").addEventListener("submit",async e=>{
    e.preventDefault();
    const categoryId=$("budgetCategory").value,amount:Number($("budgetAmount").value);
    const existing=state.budgets.find(b=>b.categoryId===categoryId);
    if(existing)await updateDoc(itemDoc("budgets",existing.id),{amount});
    else await addDoc(col("budgets"),{categoryId,amount});
    e.target.reset();
  });

  $("importCsvBtn").addEventListener("click",()=>$("csvFileInput").click());
  $("csvFileInput").addEventListener("change",async e=>{
    if(!e.target.files[0])return;
    try{
      const items=parseCsv(await e.target.files[0].text());
      let batch=writeBatch(db),count=0;
      for(const item of items){
        const ref=doc(col("transactions"));
        batch.set(ref,{...item,createdAt:serverTimestamp(),updatedAt:serverTimestamp()});
        if(++count>=400){await batch.commit();batch=writeBatch(db);count=0}
      }
      if(count)await batch.commit();
      alert(`${items.length} transações importadas.`);
    }catch(err){alert(err.message)}
    e.target.value="";
  });

  $("exportCsv").addEventListener("click",exportCsv);
  $("exportBackup").addEventListener("click",exportBackup);
  $("importBackupBtn").addEventListener("click",()=>$("backupFileInput").click());
  $("backupFileInput").addEventListener("change",async e=>{
    if(e.target.files[0])try{await importBackup(e.target.files[0]);alert("Backup restaurado.")}catch(err){alert(err.message)}
    e.target.value="";
  });

  $("clearAllData").addEventListener("click",async()=>{
    if(confirm("Tens a certeza? Faz um backup antes se quiseres conservar os dados.")){
      await deleteCollectionDocs("transactions");
      await deleteCollectionDocs("budgets");
      const snap=await getDocs(col("categories"));
      const batch=writeBatch(db);
      snap.docs.filter(d=>!d.data().builtin).forEach(d=>batch.delete(d.ref));
      await batch.commit();
    }
  });

  $("logoutBtn").addEventListener("click",()=>signOut(auth));
  window.addEventListener("resize",()=>{if(currentUser)drawTrendChart()});
}

async function init(){
  const now=new Date();
  $("monthPicker").value=`${now.getFullYear()}-${String(now.getMonth()+1).padStart(2,"0")}`;
  bindEvents();

  if(!isConfigured){
    showAuth("Firebase ainda não configurado. Abre o README e completa firebase-config.js.");
    $("authSubmit").disabled=true;
    return;
  }

  app=initializeApp(firebaseConfig);
  auth=getAuth(app);
  db=getFirestore(app);

  onAuthStateChanged(auth,async user=>{
    currentUser=user;

    if(user){
      $("userEmail").textContent=user.email||"Conta";
      $("settingsEmail").textContent=user.email||"Conta";

      try{
        $("authError").textContent="Autenticação concluída. A verificar o Firestore...";
        await ensureDefaults();
        startRealtimeSync();
        hideAuth();
      }catch(err){
        console.error("Firestore setup:", err);
        stopRealtimeSync();
        showAuth(firestoreSetupMessage(err));
        setAuthMode("login");
      }
    }else{
      stopRealtimeSync();
      state={transactions:[],categories:[],budgets:[]};
      showAuth();
    }
  });
}

init().catch(err=>{
  console.error(err);
  showAuth("Erro ao iniciar a aplicação: "+err.message);
});
