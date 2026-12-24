(function(){
  "use strict";
  var EAT_MINS = 20, HOLD_SECS = 300;

  function menu(items){ return items.map(function(m){ return {name:m[0], price:m[1], mins:m[2], veg:m[3], avail:m[4], tag:m[5]||""}; }); }

  var RESTAURANTS = [
    { id:"sai", name:"Sai Veg Mess", cuisine:"South Indian meals · Pure veg", dist:"300 m", travel:4, kitchen:10,
      prefix:"R", perParty:5, nowSeating:10, nextToken:12, seatedToday:46,
      waiting:[{id:11,name:"Ravi",party:2,source:"Walk-in",prebook:false}],
      menu:menu([
        ["Full meals (banana leaf)",120,10,true,true,"Most ordered"],
        ["Mini meals",90,8,true,true,""],
        ["Lemon rice + vadai",70,6,true,true,""],
        ["Masala dosa",80,9,true,true,""],
        ["Curd rice",60,5,true,false,""],
        ["Filter coffee",30,3,true,true,""]
      ])},
    { id:"dhaba", name:"Punjabi Dhaba Point", cuisine:"North Indian · Veg & non-veg", dist:"800 m", travel:9, kitchen:16,
      prefix:"D", perParty:5, nowSeating:7, nextToken:9, seatedToday:31,
      waiting:[{id:8,name:"Harpreet",party:3,source:"Online",prebook:true,prebookAmt:620}],
      menu:menu([
        ["Butter chicken + 2 naan",310,16,false,true,"Most ordered"],
        ["Paneer butter masala",220,14,true,true,""],
        ["Jeera rice",140,10,true,true,""],
        ["Dal tadka",160,12,true,false,""],
        ["Butter naan (2 pc)",100,6,true,true,""],
        ["Sweet lassi",80,4,true,true,""]
      ])},
    { id:"marina", name:"Marina Biryani House", cuisine:"Biryani & grill · Non-veg", dist:"650 m", travel:7, kitchen:14,
      prefix:"M", perParty:6, nowSeating:20, nextToken:23, seatedToday:58,
      waiting:[{id:21,name:"Imran",party:4,source:"Online",prebook:true,prebookAmt:880},
               {id:22,name:"Deepa",party:2,source:"Walk-in",prebook:false}],
      menu:menu([
        ["Chicken biryani",220,14,false,true,"Most ordered"],
        ["Mutton biryani",320,16,false,false,""],
        ["Egg biryani",160,12,false,true,""],
        ["Chicken 65",180,12,false,true,""],
        ["Veg biryani",150,12,true,true,""],
        ["Sweet lassi",70,4,true,true,""]
      ])},
    { id:"city", name:"City Meals & Tiffin", cuisine:"Meals, parotta, fried rice", dist:"450 m", travel:5, kitchen:12,
      prefix:"C", perParty:6, nowSeating:15, nextToken:19, seatedToday:52,
      waiting:[{id:16,name:"Manoj",party:2,source:"Walk-in",prebook:false},
               {id:17,name:"Anitha",party:3,source:"Online",prebook:true,prebookAmt:390},
               {id:18,name:"Suren",party:2,source:"Walk-in",prebook:false}],
      menu:menu([
        ["Meals (rice + 3 poriyal)",130,12,true,true,"Most ordered"],
        ["Parotta set (2 pc + salna)",110,10,true,true,""],
        ["Chicken fried rice",170,13,false,true,""],
        ["Veg noodles",130,11,true,false,""],
        ["Chapati + kurma",100,9,true,true,""],
        ["Masala tea",25,3,true,true,""]
      ])}
  ];
  var INITIAL_RESTAURANTS = JSON.stringify(RESTAURANTS);
  var WALKINS = [
    {name:"Karthik",party:2},{name:"Priya",party:3},{name:"Vijay",party:2},
    {name:"Meena",party:4},{name:"Arun",party:2},{name:"Kavitha",party:3}
  ];

  var lang = "en", breakMins = 60, selectedId = "sai", partySize = 2;
  var cart = {};            // dish index -> qty (for selected restaurant)
  var payMethod = "hotel";  // hotel | advance | full
  var my = null;            // {restId, id, name, party, items:[{name,price,qty}], total, pay, status: waiting|called|seated|rejected, startAhead}
  var waMsgs = [], alertStage = 0, noshowCount = 0, walkinIdx = 0;
  var holdEndsAt = null, holdTimer = null;
  var autoOn = false, autoTimer = null;
  var guide = {crowd:false, next:false, hold:false};

  var $ = function(id){ return document.getElementById(id); };
  var pad = function(n){ return (n < 10 ? "0" : "") + n; };
  var inr = function(n){ return "₹" + n.toLocaleString("en-IN"); };
  function esc(s){ return String(s).replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;"); }
  function sanitizeName(value){
    return String(value || "")
      .replace(/[\u0000-\u001F\u007F]/g, "")
      .replace(/[\u202A-\u202E]/g, "")
      .trim()
      .slice(0, 24) || "Guest";
  }
  function rest(){ return RESTAURANTS.filter(function(r){ return r.id === selectedId; })[0]; }
  function restById(id){ return RESTAURANTS.filter(function(r){ return r.id === id; })[0]; }
  function tokenLabel(r, id){ return r.prefix + pad(id); }
  function joinWait(r){ return r.waiting.length * r.perParty; }
  function totalLunch(r, wait){ return r.travel + wait + r.kitchen + EAT_MINS; }
  function crowdOf(wait){ return wait <= 5 ? "green" : (wait <= 12 ? "yellow" : "red"); }
  function crowdText(wait){
    var c = crowdOf(wait);
    if (lang === "ta") return c === "green" ? "🟢 Crowd kammi" : c === "yellow" ? "🟡 Medium crowd" : "🔴 Crowd adhigam";
    return c === "green" ? "🟢 Less crowd" : c === "yellow" ? "🟡 Medium crowd" : "🔴 Crowded";
  }
  function fmtTime(d){
    var h = d.getHours(), m = d.getMinutes(), ap = h >= 12 ? "PM" : "AM";
    h = h % 12; if (h === 0) h = 12;
    return h + ":" + pad(m) + " " + ap;
  }

  var toastTimer = null;
  function toast(msg){
    var el = $("toast"); el.textContent = msg; el.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function(){ el.classList.remove("show"); }, 3400);
  }

  var audioCtx = null;
  function beep(){
    try{
      audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
      if (audioCtx.state === "suspended") audioCtx.resume();
      var o = audioCtx.createOscillator(), g = audioCtx.createGain();
      o.connect(g); g.connect(audioCtx.destination);
      o.frequency.value = 880; g.gain.value = 0.08;
      o.start(); g.gain.exponentialRampToValueAtTime(0.0001, audioCtx.currentTime + 0.35);
      o.stop(audioCtx.currentTime + 0.4);
    }catch(e){}
  }

  function waPush(text){
    if (!$("notifyToggle").checked) return;
    waMsgs.push({text:text, time:fmtTime(new Date())});
    renderWa();
  }
  function renderWa(){
    var body = $("waBody");
    $("waHotel").textContent = (my ? restById(my.restId) : rest()).name;
    if (!waMsgs.length){
      body.innerHTML = '<div class="wa-empty">' +
        (lang === "ta"
          ? "Token edutha, confirmation + table alert inga varum. 👆 Hotel pick panni token edunga."
          : "Take a token and your confirmation + table alerts will land here. 👆") + "</div>";
      return;
    }
    body.innerHTML = waMsgs.map(function(m){
      return '<div class="bubble">' + m.text + '<span class="time">' + m.time + " ✓✓</span></div>";
    }).join("");
    body.scrollTop = body.scrollHeight;
  }

  /* ---------- budget / hero ---------- */
  function renderBudget(){
    var r = rest(), wait = (my && my.restId === r.id && my.status === "waiting") ? myWait() : joinWait(r);
    var total = totalLunch(r, wait);
    $("budgetSub").textContent = lang === "ta"
      ? r.name + " — travel + table wait + food ready + eating (" + EAT_MINS + " nimisham)"
      : r.name + " — travel + table wait + food ready + eating (" + EAT_MINS + " min)";
    $("breakChips").innerHTML = [45,60,75].map(function(b){
      return '<button type="button" class="chip' + (b === breakMins ? " on" : "") + '" data-break="' + b + '">' +
        (lang === "ta" ? b + " nimisham break" : b + " min break") + "</button>";
    }).join("");
    Array.prototype.forEach.call(document.querySelectorAll("[data-break]"), function(btn){
      btn.addEventListener("click", function(){ breakMins = parseInt(btn.getAttribute("data-break"),10); renderAll(); });
    });
    var segs = [
      ["seg-travel", r.travel, lang === "ta" ? "Travel" : "Travel"],
      ["seg-wait", wait, lang === "ta" ? "Table wait" : "Table wait"],
      ["seg-food", r.kitchen, lang === "ta" ? "Food ready" : "Food ready"],
      ["seg-eat", EAT_MINS, lang === "ta" ? "Eating" : "Eating"]
    ];
    var scale = Math.max(total, breakMins);
    $("timeline").innerHTML = segs.map(function(s){
      return '<div class="' + s[0] + '" style="width:' + (s[1]/scale*100) + '%">' + s[1] + "m</div>";
    }).join("");
    var colors = ["#5b8def","#f5a400","#e8502f","#0b7a6e"];
    $("legend").innerHTML = segs.map(function(s,i){
      return '<span><span><i style="background:' + colors[i] + '"></i>' + s[2] + '</span><b>' + s[1] + " min</b></span>";
    }).join("");
    var spare = breakMins - total;
    $("budgetTotal").innerHTML = spare >= 0
      ? (lang === "ta"
          ? "Total lunch ≈ <b>" + total + " nimisham</b> — unga " + breakMins + "-nimisham break-la <b>" + spare + " nimisham spare</b>. ✅"
          : "Total lunch ≈ <b>" + total + " min</b> — fits your " + breakMins + "-min break with <b>" + spare + " min to spare</b>. ✅")
      : (lang === "ta"
          ? "Total lunch ≈ <span class='over'>" + total + " nimisham</span> — " + breakMins + "-nimisham break-ku <span class='over'>" + (-spare) + " nimisham over</span>. Vera hotel paarunga. ⚠️"
          : "Total lunch ≈ <span class='over'>" + total + " min</span> — <span class='over'>" + (-spare) + " min over</span> your " + breakMins + "-min break. Pick another hotel. ⚠️");
  }

  /* ---------- restaurants ---------- */
  function renderRestaurants(){
    var sorted = RESTAURANTS.slice().sort(function(a,b){
      return totalLunch(a, joinWait(a)) - totalLunch(b, joinWait(b));
    });
    var bestId = sorted[0].id;
    $("restGrid").innerHTML = sorted.map(function(r){
      var wait = joinWait(r), total = totalLunch(r, wait), spare = breakMins - total;
      var fitCls = spare >= 10 ? "ok" : (spare >= 0 ? "tight" : "over");
      var fitTxt = spare >= 10
        ? (lang === "ta" ? "✅ Break-kulla mudiyum" : "✅ Fits your break")
        : spare >= 0
          ? (lang === "ta" ? "⚠️ Tight — " + spare + " nimisham spare" : "⚠️ Tight — " + spare + " min spare")
          : (lang === "ta" ? "❌ Break-ku over" : "❌ Over your break");
      var k = lang === "ta"
        ? ["Travel","Table wait","Food ready","Queue"]
        : ["Travel","Table wait","Food ready","In queue"];
      return '<button type="button" class="rest' + (r.id === selectedId ? " on" : "") + '" data-rest="' + r.id + '">' +
        (r.id === bestId ? '<span class="best-tag">' + (lang === "ta" ? "★ Best for your break" : "★ Best for your break") + "</span>" : "") +
        '<div class="rest-top"><div><h3>' + esc(r.name) + '</h3><div class="cuisine">' + esc(r.cuisine) + " · " + r.dist + '</div></div>' +
        '<span class="crowd ' + crowdOf(wait) + '">' + crowdText(wait) + "</span></div>" +
        '<div class="rest-metrics">' +
          "<div><div class='v'>" + r.travel + "m</div><div class='k'>" + k[0] + "</div></div>" +
          "<div><div class='v'>" + wait + "m</div><div class='k'>" + k[1] + "</div></div>" +
          "<div><div class='v'>" + r.kitchen + "m</div><div class='k'>" + k[2] + "</div></div>" +
          "<div><div class='v'>" + r.waiting.length + "</div><div class='k'>" + k[3] + "</div></div>" +
        "</div>" +
        '<div class="rest-foot"><span class="rest-total">' +
          (lang === "ta" ? "Total lunch ≈ <b>" + total + " nimisham</b>" : "Total lunch ≈ <b>" + total + " min</b>") +
          '</span><span class="fit ' + fitCls + '">' + fitTxt + "</span></div></button>";
    }).join("");
    Array.prototype.forEach.call(document.querySelectorAll("[data-rest]"), function(btn){
      btn.addEventListener("click", function(){
        var id = btn.getAttribute("data-rest");
        if (id === selectedId) return;
        if (my && (my.status === "waiting" || my.status === "called")){
          toast(lang === "ta" ? "Mudhal-la unga token cancel pannunga, apram hotel maathunga" : "Cancel your token first, then switch hotels");
          return;
        }
        selectedId = id; cart = {}; my = null; alertStage = 0; guide.crowd = true;
        renderAll();
        toast("🍽 " + rest().name + (lang === "ta" ? " select aayiduchu" : " selected"));
      });
    });
  }

  /* ---------- board ---------- */
  function renderBoard(){
    var r = rest();
    var mineCalled = my && my.restId === r.id && (my.status === "called" || my.status === "seated");
    $("servingNums").innerHTML = '<span class="' + (mineCalled ? "me" : "") + '">' +
      tokenLabel(r, mineCalled ? my.id : r.nowSeating) + "</span>";
    $("boardHotel").textContent = r.name + " · " + (lang === "ta" ? "lunch seating live" : "lunch seating live");
    var next = r.waiting[0];
    $("nextUp").textContent = next ? tokenLabel(r, next.id) : "—";
    $("nextUpSub").textContent = next
      ? next.name + " · " + next.party + (lang === "ta" ? " peru" : " people")
      : (lang === "ta" ? "Queue empty — table ready!" : "Queue empty — table ready!");
    $("waitingCount").textContent = r.waiting.length;
    $("joinWait").textContent = joinWait(r) + " min";
  }

  /* ---------- customer: menu / cart / payment ---------- */
  function cartItems(){
    var r = rest(), out = [];
    r.menu.forEach(function(d, i){
      if (cart[i]) out.push({name:d.name, price:d.price, qty:cart[i]});
    });
    return out;
  }
  function cartTotal(){ return cartItems().reduce(function(a,i){ return a + i.price * i.qty; }, 0); }
  function cartCount(){ return cartItems().reduce(function(a,i){ return a + i.qty; }, 0); }
  function payNowAmount(){
    var t = cartTotal();
    if (payMethod === "full") return t;
    if (payMethod === "advance") return Math.ceil(t * 0.2 / 10) * 10;
    return 0;
  }

  function renderCustomer(){
    var r = rest();
    $("custTitle").textContent = r.name;
    $("partyRow").innerHTML = [1,2,3,4,5,6].map(function(n){
      return '<button type="button" class="chip' + (n === partySize ? " on" : "") + '" data-party="' + n + '">' +
        n + (lang === "ta" ? " peru" : n === 1 ? " person" : " people") + "</button>";
    }).join("");
    Array.prototype.forEach.call(document.querySelectorAll("[data-party]"), function(btn){
      btn.addEventListener("click", function(){ partySize = parseInt(btn.getAttribute("data-party"),10); renderCustomer(); });
    });

    $("menuLabel").textContent = lang === "ta"
      ? "3 · Menu pre-book pannunga (optional, aana food fast-a varum)"
      : "3 · Pre-book from the menu (optional, but food comes faster)";
    $("menuList").innerHTML = r.menu.map(function(d, i){
      var qty = cart[i] || 0;
      return '<div class="dish' + (d.avail ? "" : " soldout") + '">' +
        '<div class="dish-main"><b><span class="veg-dot' + (d.veg ? "" : " nonveg") + '"></span>' + esc(d.name) + "</b>" +
        "<span>" + (d.tag ? d.tag + " · " : "") + (lang === "ta" ? "ready aaga ≈ " + d.mins + " nimisham" : "ready in ≈ " + d.mins + " min") + "</span></div>" +
        '<span class="avail ' + (d.avail ? "yes" : "no") + '">' +
          (d.avail ? (lang === "ta" ? "Available" : "Available") : (lang === "ta" ? "Sold out" : "Sold out")) + "</span>" +
        '<span class="dish-price">' + inr(d.price) + "</span>" +
        '<div class="qty">' +
          '<button type="button" data-dec="' + i + '" ' + (qty === 0 ? "disabled" : "") + ' aria-label="Remove one">−</button>' +
          '<span class="n">' + qty + "</span>" +
          '<button type="button" class="add" data-inc="' + i + '" ' + (d.avail ? "" : "disabled") + ' aria-label="Add one">+</button>' +
        "</div></div>";
    }).join("");
    Array.prototype.forEach.call(document.querySelectorAll("[data-inc]"), function(btn){
      btn.addEventListener("click", function(){
        var i = btn.getAttribute("data-inc"); cart[i] = (cart[i] || 0) + 1; renderCustomer();
      });
    });
    Array.prototype.forEach.call(document.querySelectorAll("[data-dec]"), function(btn){
      btn.addEventListener("click", function(){
        var i = btn.getAttribute("data-dec");
        cart[i] = Math.max(0, (cart[i] || 0) - 1); if (!cart[i]) delete cart[i];
        renderCustomer();
      });
    });

    var items = cartItems(), total = cartTotal();
    $("cartBox").innerHTML = items.length
      ? items.map(function(i){
          return '<div class="row"><span>' + esc(i.name) + " × " + i.qty + "</span><span>" + inr(i.price * i.qty) + "</span></div>";
        }).join("") +
        '<div class="row grand"><span>' + (lang === "ta" ? "Pre-book total (" + cartCount() + " items)" : "Pre-book total (" + cartCount() + " items)") +
        "</span><b>" + inr(total) + "</b></div>"
      : (lang === "ta"
          ? "Innum food select pannala. Token mattum edukalam — aana pre-book panna table-la ukkandha udane food ready aaga start aagum. 🍽"
          : "No food selected yet. You can take a token only — but pre-booking means the kitchen is ready the moment you sit. 🍽");

    $("kitchenNote").innerHTML = lang === "ta"
      ? "👨‍🍳 <b>Kitchen eppo start aagum?</b> Neenga 1 token away vandha kitchen-ku heads-up pogum, <b>check-in panna dhaan cooking start</b>. So food fresh, varala-na waste-um illa."
      : "👨‍🍳 <b>When does the kitchen start?</b> They get a heads-up when you are 1 token away, and <b>cooking starts when you check in</b>. Food stays fresh, and nothing is wasted if you don't come.";

    var adv = Math.ceil(total * 0.2 / 10) * 10;
    var opts = [
      {id:"hotel", amt: total ? inr(total) : "—",
       title: lang === "ta" ? "Hotel-la pay pannunga" : "Pay at the restaurant",
       sub: lang === "ta" ? "Saaptutu bill-la pay. Ippo edhuvum illa." : "Pay with your bill after eating. Nothing now."},
      {id:"advance", amt: total ? inr(adv) : "—",
       title: lang === "ta" ? "UPI advance (20%)" : "UPI advance (20%)",
       sub: lang === "ta" ? "Chinna advance token confirm pannum, balance hotel-la. Fake token kammi aagum."
                          : "Small advance confirms your token, balance at the hotel. Keeps fake tokens away."},
      {id:"full", amt: total ? inr(total) : "—",
       title: lang === "ta" ? "Full UPI pay ippove" : "Pay full by UPI now",
       sub: lang === "ta" ? "Bill waiting illa — saaptutu kelambalam." : "No bill waiting — eat and leave."}
    ];
    $("payOptions").innerHTML = opts.map(function(o){
      return '<button type="button" class="pay-opt' + (payMethod === o.id ? " on" : "") + '" data-pay="' + o.id + '">' +
        '<span class="radio"></span><span><b>' + o.title + "</b><span>" + o.sub + '</span></span>' +
        '<span class="amt">' + o.amt + "</span></button>";
    }).join("");
    Array.prototype.forEach.call(document.querySelectorAll("[data-pay]"), function(btn){
      btn.addEventListener("click", function(){ payMethod = btn.getAttribute("data-pay"); renderCustomer(); });
    });

    var wait = joinWait(r), totalTime = totalLunch(r, wait);
    $("joinBtn").textContent = items.length
      ? (lang === "ta"
          ? "🎟 Token + food pre-book (" + inr(total) + ") · table ≈ " + wait + " nimisham"
          : "🎟 Get token + pre-book food (" + inr(total) + ") · table in ≈ " + wait + " min")
      : (lang === "ta"
          ? "🎟 Token edukka · table ≈ " + wait + " nimisham · total lunch ≈ " + totalTime + " nimisham"
          : "🎟 Get my token · table in ≈ " + wait + " min · total lunch ≈ " + totalTime + " min");
  }

  /* ---------- my token ---------- */
  function myAhead(){
    if (!my) return 0;
    var r = restById(my.restId);
    var idx = -1;
    r.waiting.forEach(function(t, i){ if (t.id === my.id) idx = i; });
    return idx < 0 ? 0 : idx;
  }
  function myWait(){
    if (!my) return 0;
    if (my.status !== "waiting") return 0;
    var r = restById(my.restId);
    return Math.max(2, myAhead() * r.perParty);
  }
  function payStatusText(){
    if (!my || !my.items.length) return lang === "ta" ? "Food pre-book pannala — hotel-la order pannunga" : "No food pre-booked — order at the hotel";
    if (my.pay === "full") return (lang === "ta" ? "✅ UPI full pay aayiduchu (demo): " : "✅ Paid in full by UPI (demo): ") + inr(my.total);
    if (my.pay === "advance") return (lang === "ta"
      ? "✅ UPI advance pay aayiduchu (demo): " + inr(my.payNow) + " · balance hotel-la " + inr(my.total - my.payNow)
      : "✅ UPI advance paid (demo): " + inr(my.payNow) + " · balance at hotel " + inr(my.total - my.payNow));
    return (lang === "ta" ? "🧾 Hotel-la pay pannunga: " : "🧾 Pay at the restaurant: ") + inr(my.total);
  }

  function renderMine(){
    var has = !!my;
    $("joinForm").style.display = has ? "none" : "";
    $("myToken").style.display = has ? "" : "none";
    if (!has){ renderCustomer(); return; }
    var r = restById(my.restId);
    $("myNum").textContent = tokenLabel(r, my.id);
    $("myMeta").textContent = my.name + " · " + my.party + (lang === "ta" ? " peru · " : " people · ") + r.name;

    var ahead = myAhead(), wait = myWait();
    var leaveAt = new Date(Date.now() + Math.max(0, wait - r.travel) * 60000);
    $("myAhead").textContent = my.status === "waiting" ? ahead : "0";
    $("myWait").textContent = my.status === "waiting" ? "≈ " + wait + " min"
      : my.status === "called" ? (lang === "ta" ? "Ippo!" : "Now!")
      : my.status === "seated" ? (lang === "ta" ? "Ukkaandhaachu" : "Seated") : "—";
    $("myLeave").textContent = my.status === "waiting"
      ? (wait <= r.travel ? (lang === "ta" ? "Ippo!" : "Now!") : fmtTime(leaveAt))
      : "🏃";
    var pct = my.startAhead > 0 ? Math.round((1 - ahead / my.startAhead) * 100) : 100;
    $("myProgress").style.width = (my.status === "waiting" ? Math.max(6, pct) : 100) + "%";

    var totalTime = totalLunch(r, wait);
    if (my.status === "waiting" && my.arrived){
      $("leaveNote").innerHTML = lang === "ta"
        ? "📍 <span>Neenga vandhaachu</span> — staff-ku theriyum. Munnadi " + ahead + " party, turn vandha udane table. Queue order fair-a dhaan irukkum."
        : "📍 <span>You're here</span> — staff know. " + ahead + " party ahead, table the moment your turn comes. Queue order stays fair.";
    } else if (my.status === "waiting"){
      $("leaveNote").innerHTML = wait <= r.travel
        ? (lang === "ta" ? "🏃 <span>Ippove kelambunga</span> — unga turn near! Total lunch ≈ " + totalTime + " nimisham."
                         : "🏃 <span>Leave office now</span> — your turn is close! Total lunch ≈ " + totalTime + " min.")
        : (lang === "ta"
            ? "☕ Office-la relax pannunga. <span>" + fmtTime(leaveAt) + "</span> kelambina correct-a table-ku varuveenga. Total lunch ≈ " + totalTime + " nimisham."
            : "☕ Relax at your desk. Leave at <span>" + fmtTime(leaveAt) + "</span> and walk straight to your table. Total lunch ≈ " + totalTime + " min.");
    } else if (my.status === "seated"){
      $("leaveNote").innerHTML = lang === "ta"
        ? "👨‍🍳 Kitchen cooking start aayiduchu — food ≈ <span>" + r.kitchen + " nimishathula</span> table-ku varum. Nalla saapdunga!"
        : "👨‍🍳 Kitchen has started cooking — food reaches your table in ≈ <span>" + r.kitchen + " min</span>. Enjoy your lunch!";
    } else {
      $("leaveNote").innerHTML = "";
    }

    var holdStatus = $("holdStatus");
    if (my.status === "waiting"){
      var prev = ahead > 0 ? r.waiting[ahead - 1] : null;
      holdStatus.classList.add("show");
      if (my.arrived){
        holdStatus.innerHTML = lang === "ta"
          ? "⏸ <b>5-nimisham hold: start aagala.</b> Neenga check-in panniteenga, so token <b>" + tokenLabel(r, my.id) + "</b> call panna udane table — countdown thevaiye illa."
          : "⏸ <b>5-minute hold: not started.</b> You're checked in, so when token <b>" + tokenLabel(r, my.id) + "</b> is called you go straight to the table — no countdown needed.";
      } else if (prev){
        holdStatus.innerHTML = lang === "ta"
          ? "⏸ <b>5-nimisham hold: innum start aagala.</b><br>Token <b>" + tokenLabel(r, prev.id) + "</b> mudinju, unga token <b>" + tokenLabel(r, my.id) + "</b> call panna <b>appodhaan</b> 5-nimisham countdown start aagum. Adhu varaikkum hold-um illa, auto-cancel-um illa."
          : "⏸ <b>5-minute hold: not started yet.</b><br>It starts <b>only after token " + tokenLabel(r, prev.id) + " is completed and your token " + tokenLabel(r, my.id) + " is called</b>. Until then there is no hold countdown and your token cannot auto-cancel.";
      } else {
        holdStatus.innerHTML = lang === "ta"
          ? "⏸ <b>5-nimisham hold: innum start aagala.</b><br>Neenga dhaan aduthu. Staff unga token <b>" + tokenLabel(r, my.id) + "</b> call panna <b>appodhaan</b> 5-nimisham countdown start aagum."
          : "⏸ <b>5-minute hold: not started yet.</b><br>You're next in line. The 5-minute countdown starts <b>only when staff call your token " + tokenLabel(r, my.id) + "</b> — not before.";
      }
    } else {
      holdStatus.classList.remove("show");
      holdStatus.innerHTML = "";
    }

    $("orderSummary").innerHTML =
      (my.items.length
        ? my.items.map(function(i){
            return '<div class="row"><span>' + esc(i.name) + " × " + i.qty + "</span><span>" + inr(i.price * i.qty) + "</span></div>";
          }).join("") +
          '<div class="row grand"><span>' + (lang === "ta" ? "Pre-book total" : "Pre-book total") + "</span><span>" + inr(my.total) + "</span></div>"
        : "") +
      '<div style="margin-top:6px">' + payStatusText() + "</div>" +
      (my.items.length && my.status === "waiting"
        ? '<div style="margin-top:4px;color:var(--muted)">' +
          (ahead <= 1
            ? (lang === "ta" ? "👨‍🍳 Kitchen-ku heads-up poayiduchu — check-in panna cooking start aagum."
                             : "👨‍🍳 Kitchen has the heads-up — cooking starts when you check in.")
            : (lang === "ta" ? "👨‍🍳 Kitchen innum start pannala — neenga near vandha dhaan, food fresh-a irukkum."
                             : "👨‍🍳 Kitchen hasn't started yet — it starts when you're near, so food stays fresh."))
          + "</div>"
        : "");

    var hold = $("holdBanner"), seated = $("seatedBanner"), rejected = $("rejectedBanner");
    hold.classList.toggle("show", my.status === "called");
    seated.classList.toggle("show", my.status === "seated");
    rejected.classList.toggle("show", my.status === "rejected");
    if (my.status === "called") renderHold();
    if (my.status === "seated"){
      seated.innerHTML = lang === "ta"
        ? "🎉 Table kedachiduchu, " + esc(my.name) + "! Food ready aagitu irukku. " + breakMins + "-nimisham break-kulla saaptutu poiralam. ✅"
        : "🎉 You're seated, " + esc(my.name) + "! Food is on its way. Lunch fits inside your " + breakMins + "-min break. ✅";
    }
    if (my.status === "rejected"){
      rejected.innerHTML = lang === "ta"
        ? "❌ Token " + tokenLabel(r, my.id) + " cancel aayiduchu — 5 nimisham hold-la varala. Table adutha party-ku poayiduchu. Marupadiyum token edukalam."
        : "❌ Token " + tokenLabel(r, my.id) + " was cancelled — no arrival within the 5-minute hold. The table went to the next party. You can take a fresh token.";
    }

    var checkin = $("checkinBtn"), cancel = $("cancelBtn");
    if (my.status === "waiting"){
      checkin.style.display = "";
      checkin.disabled = !!my.arrived;
      checkin.textContent = my.arrived
        ? (lang === "ta" ? "✓ Check-in aayiduchu — turn-ku wait pannunga" : "✓ Checked in — waiting for your turn")
        : (lang === "ta" ? "📍 Naan vandhuten — check in" : "📍 I'm here — check in");
      cancel.textContent = lang === "ta" ? "Token cancel pannu" : "Cancel my token";
    } else if (my.status === "called"){
      checkin.style.display = "";
      checkin.disabled = false;
      checkin.textContent = lang === "ta" ? "📍 Naan vandhuten — table-ku vaanga" : "📍 I'm here — take my table";
      cancel.textContent = lang === "ta" ? "Token cancel pannu" : "Cancel my token";
    } else if (my.status === "seated"){
      checkin.style.display = "none";
      cancel.textContent = lang === "ta" ? "Saaptachu — pudhu token" : "Done eating — take a new token";
    } else {
      checkin.style.display = "none";
      cancel.textContent = lang === "ta" ? "Pudhu token edukka" : "Take a fresh token";
    }
  }

  function renderHold(){
    if (!my || my.status !== "called" || !holdEndsAt) return;
    var left = Math.max(0, Math.round((holdEndsAt - Date.now()) / 1000));
    var mm = Math.floor(left / 60), ss = left % 60;
    $("holdBanner").innerHTML =
      (lang === "ta" ? "🔔 Unga token " : "🔔 Your token ") + tokenLabel(restById(my.restId), my.id) +
      (lang === "ta" ? " call aayiduchu — 5-nimisham hold <b>ippo dhaan</b> start!" : " has been called — your 5-minute hold starts <b>now</b>!") +
      '<div class="hold-count">' + mm + ":" + pad(ss) + "</div>" +
      (lang === "ta"
        ? "Indha time-kulla vaanga — illana token <b>auto-cancel</b> aayidum, table adutha party-ku pogum."
        : "Reach within this time — otherwise your token <b>auto-cancels</b> and the table goes to the next party.");
  }

  /* ---------- staff ---------- */
  function renderStaff(){
    var r = rest();
    $("statSeated").textContent = r.seatedToday;
    $("statWaiting").textContent = r.waiting.length;
    $("statPrebook").textContent = r.waiting.filter(function(t){ return t.prebook; }).length;
    $("statNoshow").textContent = noshowCount;
    $("ruleBox").innerHTML = lang === "ta"
      ? "<b>5-nimisham rule:</b> hold token call panna dhaan start aagum — token 9 mudinju, token 10 call panna, <b>appodhaan</b> token 10-ku 5 nimisham. Munnadi tokens irukkum bodhu countdown-um illa, auto-cancel-um illa. Call panna customer 5 nimishathula varala-na andha token reject/cancel, table adutha party-ku."
      : "<b>The 5-minute rule:</b> the hold starts <b>only when a token is called</b> — token 9 finishes, token 10 is called, <b>then</b> token 10 gets 5 minutes. While earlier tokens are still ahead, there is no countdown and no auto-cancel. If the called customer doesn't arrive within those 5 minutes, that token is rejected/cancelled and the table goes to the next party.";
    $("nextBtn").disabled = !r.waiting.length || (my && my.status === "called");
    $("noshowBtn").disabled = !(my && my.status === "called");
    renderStaffExtras(r);

    if (!r.waiting.length && !(my && my.status === "called")){
      $("queueList").innerHTML = '<div class="qempty">' +
        (lang === "ta" ? "Queue empty! 🎉 Table ready — walk-in add pannunga, illa neengale token edunga."
                       : "Queue is empty! 🎉 Tables are free — add a walk-in, or take a token yourself.") + "</div>";
      return;
    }
    var rows = "";
    if (my && my.restId === r.id && my.status === "called"){
      rows += '<div class="qrow called me"><div class="qnum">' + tokenLabel(r, my.id) + "</div>" +
        '<div class="qmain"><b>' + esc(my.name) + "</b><span>" + my.party + (lang === "ta" ? " peru · call aayiduchu · 5-nimisham countdown odudhu" : " people · called · 5-min countdown running") + "</span></div>" +
        '<span class="qtag called">' + (lang === "ta" ? "Called · 5 min" : "Called · 5 min") + "</span></div>";
    }
    rows += r.waiting.map(function(t, i){
      var isMe = my && my.restId === r.id && t.id === my.id;
      var tag = isMe ? (my.arrived ? (lang === "ta" ? "Neenga · Vandhaachu ✓" : "You · Arrived ✓") : (lang === "ta" ? "Neenga" : "You"))
        : i === 0 ? (lang === "ta" ? "Aduthu" : "Next") : t.source;
      var eta = "≈ " + Math.max(2, i * r.perParty) + " min";
      return '<div class="qrow' + (isMe ? " me" : "") + '"><div class="qnum">' + tokenLabel(r, t.id) + "</div>" +
        '<div class="qmain"><b>' + esc(t.name) + "</b><span>" + t.party + (lang === "ta" ? " peru" : " people") +
        (t.prebook ? (lang === "ta" ? " · food pre-booked 🍽" : " · food pre-booked 🍽") : "") + " · " + eta +
        (lang === "ta" ? " · ⏸ hold start aagala" : " · ⏸ hold not started") + "</span></div>" +
        '<span class="qtag ' + (isMe ? "you" : i === 0 ? "next" : "") + '">' + tag + "</span></div>";
    }).join("");
    $("queueList").innerHTML = rows;
  }


  function renderStaffExtras(r){
    var pre = r.waiting.filter(function(t){ return t.prebook; });
    var preValue = pre.reduce(function(a,t){ return a + (t.prebookAmt || 0); }, 0);
    $("ownerStrip").innerHTML = lang === "ta"
      ? "💰 Queue-la pre-booked orders: <b>" + pre.length + " · " + inr(preValue) + "</b> · Pudhusa join panna table ≈ <b>" +
        joinWait(r) + " nimisham</b> · Inniku seated: <b>" + r.seatedToday + " parties</b>"
      : "💰 Pre-booked orders in queue: <b>" + pre.length + " · " + inr(preValue) + "</b> · Join now, table in ≈ <b>" +
        joinWait(r) + " min</b> · Seated today: <b>" + r.seatedToday + " parties</b>";

    if (!pre.length){
      $("kitchenBox").innerHTML = lang === "ta"
        ? "👨‍🍳 Ippo pre-booked order edhuvum queue-la illa. Customer food pre-book panna, kitchen-ku inga heads-up varum — cooking check-in-la dhaan start aagum."
        : "👨‍🍳 No pre-booked orders in the queue right now. When a customer pre-books, the kitchen sees the heads-up here — cooking still starts only at check-in.";
    } else {
      $("kitchenBox").innerHTML = pre.map(function(t){
        var idx = r.waiting.indexOf(t);
        var eta = Math.max(2, idx * r.perParty);
        var items = (my && my.restId === r.id && t.id === my.id && my.items.length)
          ? " — " + my.items.map(function(i){ return esc(i.name) + " ×" + i.qty; }).join(", ")
          : "";
        return "👨‍🍳 <b>" + tokenLabel(r, t.id) + " · " + esc(t.name) + "</b> (" + t.party +
          (lang === "ta" ? " peru" : " people") + ") · " + inr(t.prebookAmt || 0) + items +
          (lang === "ta" ? " · table ≈ " + eta + " nimisham, apram cooking start" : " · table in ≈ " + eta + " min, then cooking starts");
      }).join("<br>");
    }

    $("menuCtl").innerHTML = r.menu.map(function(d, i){
      return '<div class="menu-ctl-row"><span class="nm">' + esc(d.name) +
        "<small>" + inr(d.price) + " · " + (lang === "ta" ? "ready ≈ " + d.mins + " nimisham" : "ready in ≈ " + d.mins + " min") + "</small></span>" +
        '<button type="button" class="avail-btn ' + (d.avail ? "yes" : "no") + '" data-avail="' + i + '">' +
        (d.avail ? (lang === "ta" ? "● Available" : "● Available") : (lang === "ta" ? "● Sold out" : "● Sold out")) +
        "</button></div>";
    }).join("");
    Array.prototype.forEach.call(document.querySelectorAll("[data-avail]"), function(btn){
      btn.addEventListener("click", function(){
        var i = parseInt(btn.getAttribute("data-avail"), 10);
        var d = rest().menu[i];
        d.avail = !d.avail;
        if (!d.avail && cart[i]) delete cart[i];
        toast(d.avail
          ? "✅ " + d.name + (lang === "ta" ? " marupadiyum available" : " is available again")
          : "🚫 " + d.name + (lang === "ta" ? " sold out — customer menu-la udane theriyum" : " sold out — customers see it instantly"));
        renderAll();
      });
    });
  }

  /* ---------- presenter guide ---------- */
  var GUIDE_STEPS = [
    {target:"hotels",
     en:"Tap a hotel card — show green / yellow / red live crowd",
     ta:"Hotel card tap pannunga — green / yellow / red live crowd kaatunga",
     hintEn:"Step 1 of 6 · tap to jump there", hintTa:"Step 1 of 6 · anga poga tap pannunga"},
    {target:"demo",
     en:"Add a dish — show menu pre-book and sold-out items",
     ta:"Oru dish add pannunga — menu pre-book + sold-out kaatunga",
     hintEn:"Step 2 of 6", hintTa:"Step 2 of 6"},
    {target:"demo",
     en:"Tap “Get my token” — show the WhatsApp confirmation",
     ta:"“Token edukka” tap pannunga — WhatsApp confirmation kaatunga",
     hintEn:"Step 3 of 6", hintTa:"Step 3 of 6"},
    {target:"demo",
     en:"Staff taps “Next table” — queue moves live, alerts go out",
     ta:"Staff “Adutha table” tap pannuvaanga — queue live-a move aagum",
     hintEn:"Step 4 of 6 · or switch on Auto demo", hintTa:"Step 4 of 6 · illa Auto demo on pannunga"},
    {target:"demo",
     en:"Your token is called — only now does the 5-minute hold start",
     ta:"Unga token call aayiduchu — ippo dhaan 5-nimisham hold start",
     hintEn:"Step 5 of 6 · this is the rule owners love", hintTa:"Step 5 of 6 · owner-ku pidicha rule idhu dhaan"},
    {target:"demo",
     en:"Tap “I'm here” — seated, kitchen starts cooking",
     ta:"“Naan vandhuten” tap pannunga — seated, kitchen cooking start",
     hintEn:"Step 6 of 6", hintTa:"Step 6 of 6"}
  ];
  function guideDone(){
    return [
      guide.crowd || !!my,
      cartCount() > 0 || !!my,
      !!my,
      guide.next,
      guide.hold || !!(my && (my.status === "called" || my.status === "seated" || my.status === "rejected")),
      !!(my && my.status === "seated")
    ];
  }
  function renderGuide(){
    var done = guideDone();
    var now = done.indexOf(false);
    var btn = $("guideStep");
    if (now === -1){
      btn.innerHTML = (lang === "ta"
        ? "🎉 Full flow kaatiyaachu! Ippo owner gains + free pilot paarunga ↓"
        : "🎉 Full flow shown! Now show the owner gains + free pilot ↓") +
        "<small>" + (lang === "ta" ? "6 of 6 mudinjadhu · tap panna anga pogum" : "6 of 6 done · tap to jump there") + "</small>";
      btn.setAttribute("data-target", "owner");
    } else {
      var st = GUIDE_STEPS[now];
      btn.innerHTML = esc(lang === "ta" ? st.ta : st.en) +
        "<small>" + esc(lang === "ta" ? st.hintTa : st.hintEn) + "</small>";
      btn.setAttribute("data-target", st.target);
    }
    $("guideDots").innerHTML = done.map(function(d, i){
      return '<span class="g-dot' + (d ? " done" : i === now ? " now" : "") + '">' + (d ? "✓" : i + 1) + "</span>";
    }).join("");
  }

  /* ---------- owner ROI estimate ---------- */
  function renderRoi(){
    var cust = parseInt($("roiCust").value, 10),
        bill = parseInt($("roiBill").value, 10),
        walk = parseInt($("roiWalk").value, 10);
    $("roiCustOut").textContent = cust;
    $("roiBillOut").textContent = inr(bill);
    $("roiWalkOut").textContent = walk + "%";
    var lost = cust * walk / 100, recovered = lost / 2;
    var perDay = recovered * bill, perMonth = perDay * 26;
    var fee = 1499, payback = perDay > 0 ? Math.max(1, Math.ceil(fee / perDay)) : 0;
    var recTxt = (Math.round(recovered * 10) / 10).toLocaleString("en-IN");
    $("roiResult").innerHTML =
      '<div class="r-label">' + (lang === "ta" ? "Extra lunch revenue / maasam" : "Extra lunch revenue / month") + "</div>" +
      '<div class="r-big">≈ ' + inr(Math.round(perMonth / 100) * 100) + "</div>" +
      (lang === "ta"
        ? "<p>Queue paathu poara <b>" + (Math.round(lost * 10) / 10) + " customer/day</b>-la paadhi, <b>" + recTxt +
          " peru/day</b> thirumba vandhaale podhum.<br>WaitLess fee <b>₹999–1,999/maasam</b> — <b>" + payback +
          " lunch day</b>-laye adhu pay aayidum.</p>"
        : "<p>That is just half of the <b>" + (Math.round(lost * 10) / 10) + " customers/day</b> who walk away — <b>" +
          recTxt + " back per day</b>.<br>WaitLess at <b>₹999–1,999/month</b> pays for itself in about <b>" +
          payback + " lunch day" + (payback === 1 ? "" : "s") + "</b>.</p>");
  }

  function renderAll(){
    renderBudget(); renderRestaurants(); renderBoard(); renderMine(); renderStaff(); renderWa();
    renderGuide(); renderRoi();
    $("standeeHotel").textContent = rest().name;
  }

  /* ---------- actions ---------- */
  function checkAlerts(){
    if (!my || my.status !== "waiting") return;
    var ahead = myAhead(), r = restById(my.restId);
    if (ahead <= 1 && alertStage < 2){
      alertStage = 2;
      waPush(lang === "ta"
        ? "⏰ " + esc(my.name) + ", unga turn near! Munnadi <b>" + ahead + " party</b> dhaan. <b>Ippove kelambunga</b> — hold innum start aagala — token <b>" + tokenLabel(r, my.id) + "</b> call panna appodhaan 5 nimisham start aagum."
        : "⏰ " + esc(my.name) + ", your turn is near! Only <b>" + ahead + " party</b> ahead. <b>Leave office now</b> — your 5-minute hold has not started yet — it starts only when token <b>" + tokenLabel(r, my.id) + "</b> is called.");
      toast(lang === "ta" ? "⏰ Turn near! WhatsApp alert poachu" : "⏰ Turn near! WhatsApp alert sent");
      beep();
    } else if (ahead <= 3 && alertStage < 1){
      alertStage = 1;
      waPush(lang === "ta"
        ? "👋 " + esc(my.name) + ", queue move aagudhu. Munnadi <b>" + ahead + " parties</b>, table ≈ <b>" + myWait() + " nimisham</b>."
        : "👋 " + esc(my.name) + ", the queue is moving. <b>" + ahead + " parties</b> ahead, table in ≈ <b>" + myWait() + " min</b>.");
    }
  }

  function joinQueue(){
    var r = rest();
    var name = sanitizeName($("custName").value);
    var items = cartItems(), total = cartTotal();
    var t = {id:r.nextToken, name:name, party:partySize, source:"Online", prebook:items.length > 0, prebookAmt:total};
    r.waiting.push(t);
    my = {restId:r.id, id:r.nextToken, name:name, party:partySize, items:items, total:total,
          pay:payMethod, payNow:payNowAmount(), status:"waiting", arrived:false, startAhead:r.waiting.length - 1};
    r.nextToken++;
    alertStage = 0;
    var wait = myWait(), leaveAt = new Date(Date.now() + Math.max(0, wait - r.travel) * 60000);
    var orderLine = items.length
      ? (lang === "ta"
          ? "<br>🍽 Pre-book: " + items.map(function(i){ return esc(i.name) + " ×" + i.qty; }).join(", ") + " — " + inr(total) + ". " + payStatusText()
          : "<br>🍽 Pre-booked: " + items.map(function(i){ return esc(i.name) + " ×" + i.qty; }).join(", ") + " — " + inr(total) + ". " + payStatusText())
      : "";
    waPush(lang === "ta"
      ? "✅ Vanakkam " + esc(name) + "! " + esc(r.name) + "-la unga token <b>" + tokenLabel(r, my.id) + "</b> (" + partySize + " peru). Table ≈ <b>" + wait + " nimisham</b>, <b>" + fmtTime(leaveAt) + "</b> kelambunga." + orderLine + "<br>⏸ 5-nimisham hold innum start aagala. Munnadi tokens mudinju unga token call panna appodhaan 5 nimisham start aagum."
      : "✅ Hi " + esc(name) + "! Your token at " + esc(r.name) + " is <b>" + tokenLabel(r, my.id) + "</b> (" + partySize + " people). Table in ≈ <b>" + wait + " min</b>, leave office by <b>" + fmtTime(leaveAt) + "</b>." + orderLine + "<br>⏸ Your 5-minute hold has <b>not</b> started yet. It starts only after the tokens ahead of you are done and your token is called.");
    toast("🎟 " + (lang === "ta" ? "Token " : "Token ") + tokenLabel(r, my.id) + (lang === "ta" ? " ready!" : " is yours!"));
    renderAll(); checkAlerts();
  }

  function callMine(){
    guide.hold = true;
    var r = restById(my.restId);
    if (my.arrived){
      r.waiting = r.waiting.filter(function(t){ return t.id !== my.id; });
      seatMine();
      toast(lang === "ta" ? "🎉 Neenga already inga irukkeenga — table unga dhaan!" : "🎉 You're already here — straight to your table!");
      return;
    }
    r.waiting = r.waiting.filter(function(t){ return t.id !== my.id; });
    my.status = "called";
    holdEndsAt = Date.now() + HOLD_SECS * 1000;
    clearInterval(holdTimer);
    holdTimer = setInterval(function(){
      if (!my || my.status !== "called"){ clearInterval(holdTimer); return; }
      renderHold();
      if (Date.now() >= holdEndsAt) expireToken(false);
    }, 500);
    waPush(lang === "ta"
      ? "🔔 <b>Unga token call aayiduchu, " + esc(my.name) + "!</b> Token <b>" + tokenLabel(r, my.id) + "</b> — 5-nimisham hold <b>ippo dhaan start</b>. <b>5 nimishathula</b> vaanga, illana token cancel aayidum."
      : "🔔 <b>Your token has been called, " + esc(my.name) + "!</b> Token <b>" + tokenLabel(r, my.id) + "</b> — your 5-minute hold starts <b>now</b>. Reach within <b>5 minutes</b> or the token auto-cancels.");
    toast(lang === "ta" ? "🔔 Token call aayiduchu! 5-nimisham hold ippo dhaan start" : "🔔 Token called! 5-minute hold starts now");
    beep();
    renderAll();
  }

  function expireToken(simulated){
    if (!my || my.status !== "called") return;
    var r = restById(my.restId);
    clearInterval(holdTimer); holdEndsAt = null;
    my.status = "rejected"; noshowCount++;
    waPush(lang === "ta"
      ? "❌ Sorry " + esc(my.name) + ", token <b>" + tokenLabel(r, my.id) + "</b> cancel aayiduchu — 5 nimisham hold-la varala. Table adutha party-ku poayiduchu. Marupadiyum token edukalam."
      : "❌ Sorry " + esc(my.name) + ", token <b>" + tokenLabel(r, my.id) + "</b> was cancelled — no arrival within the 5-minute hold. The table went to the next party. You can take a fresh token.");
    toast(lang === "ta" ? "❌ Token cancel — 5 nimisham hold mudinjadhu" : "❌ Token cancelled — 5-minute hold expired");
    renderAll();
    // table goes to the next party
    setTimeout(function(){ advanceQueue(true); }, 600);
  }

  function advanceQueue(silent){
    guide.next = true;
    var r = rest();
    if (my && my.status === "called") return;
    if (!r.waiting.length) return;
    var next = r.waiting[0];
    if (my && my.restId === r.id && next.id === my.id && my.status === "waiting"){
      callMine();
      return;
    }
    r.waiting.shift();
    r.nowSeating = next.id;
    r.seatedToday++;
    if (!silent){
      toast("⏭ " + tokenLabel(r, next.id) + " · " + next.name +
        (lang === "ta" ? " table-ku poitaanga" : " seated at their table"));
    }
    renderAll(); checkAlerts();
  }

  function addWalkin(){
    var r = rest();
    var w = WALKINS[walkinIdx % WALKINS.length]; walkinIdx++;
    r.waiting.push({id:r.nextToken, name:w.name, party:w.party, source:"Walk-in", prebook:false});
    toast("🚶 " + w.name + (lang === "ta" ? " walk-in · Token " : " walked in · Token ") + tokenLabel(r, r.nextToken));
    r.nextToken++;
    renderAll();
  }

  function seatMine(){
    var r = restById(my.restId);
    clearInterval(holdTimer); holdEndsAt = null;
    my.status = "seated";
    r.nowSeating = my.id;
    r.seatedToday++;
    waPush(lang === "ta"
      ? "🎉 Welcome " + esc(my.name) + "! Table ready, " + (my.items.length ? "kitchen cooking start aayiduchu — food ≈ <b>" + r.kitchen + " nimisham</b>." : "menu-la order pannunga.") + " Nalla saapdunga! 🍽"
      : "🎉 Welcome " + esc(my.name) + "! You're seated, " + (my.items.length ? "the kitchen has started — food in ≈ <b>" + r.kitchen + " min</b>." : "please order from the menu.") + " Enjoy your lunch! 🍽");
    beep();
    renderAll();
  }

  function checkIn(){
    if (!my) return;
    var r = restById(my.restId);
    if (my.status === "waiting"){
      // Arrived early: staff know you're here, but the queue order stays fair.
      my.arrived = true;
      var ahead = myAhead();
      waPush(lang === "ta"
        ? "📍 Check-in aayiduchu, " + esc(my.name) + "! Neenga vandhadhu hotel-ku theriyum. Munnadi <b>" + ahead +
          " party</b> — token <b>" + tokenLabel(r, my.id) + "</b> call panna udane table, waiting area-la irunga."
        : "📍 Checked in, " + esc(my.name) + "! The hotel knows you're here. <b>" + ahead +
          " party</b> ahead — the moment token <b>" + tokenLabel(r, my.id) + "</b> is called, the table is yours.");
      toast(lang === "ta" ? "📍 Check-in done — staff-ku theriyum, turn vandha table" : "📍 Checked in — staff know you're here");
      renderAll();
      return;
    }
    if (my.status === "called"){
      seatMine();
      toast(lang === "ta" ? "🎉 Check-in done — table unga dhaan!" : "🎉 Checked in — the table is yours!");
    }
  }

  function clearMy(){
    if (my && (my.status === "waiting")){
      var r = restById(my.restId);
      r.waiting = r.waiting.filter(function(t){ return t.id !== my.id; });
    }
    clearInterval(holdTimer); holdEndsAt = null;
    my = null; cart = {}; alertStage = 0;
    renderAll();
  }

  function setAuto(on){
    autoOn = on;
    $("autoToggle").checked = on;
    $("autoBar").style.display = on ? "block" : "none";
    clearTimeout(autoTimer);
    if (on){
      toast(lang === "ta" ? "▶ Auto demo start — tables thana free aagum" : "▶ Auto demo on — tables free up on their own");
      scheduleAuto();
    }
  }
  function scheduleAuto(){
    if (!autoOn) return;
    var fill = $("autoBarFill");
    fill.style.transition = "none"; fill.style.width = "0%";
    void fill.offsetWidth;
    fill.style.transition = "width 5s linear"; fill.style.width = "100%";
    autoTimer = setTimeout(function(){
      if (my && my.status === "called"){
        // pause while the user's table is held — they must check in
      } else if (rest().waiting.length){
        advanceQueue(false);
      } else {
        addWalkin();
      }
      scheduleAuto();
    }, 5000);
  }

  function setLang(l){
    lang = l;
    $("langEn").classList.toggle("on", l === "en");
    $("langTa").classList.toggle("on", l === "ta");
    Array.prototype.forEach.call(document.querySelectorAll("[data-en]"), function(el){
      el.textContent = el.getAttribute(l === "ta" ? "data-ta" : "data-en");
    });
    renderAll();
  }

  $("joinBtn").addEventListener("click", joinQueue);
  $("nextBtn").addEventListener("click", function(){ advanceQueue(false); });
  $("walkinBtn").addEventListener("click", addWalkin);
  $("noshowBtn").addEventListener("click", function(){ expireToken(true); });
  $("checkinBtn").addEventListener("click", checkIn);
  $("cancelBtn").addEventListener("click", function(){
    var wasWaiting = my && my.status === "waiting";
    var wasCalled = my && my.status === "called";
    clearMy();
    if (wasWaiting || wasCalled){
      toast(lang === "ta" ? "Token cancel aayiduchu" : "Your token was cancelled");
    }
  });
  $("resetBtn").addEventListener("click", function(){
    setAuto(false);
    clearInterval(holdTimer); holdEndsAt = null;
    RESTAURANTS = JSON.parse(INITIAL_RESTAURANTS);
    selectedId = "sai"; partySize = 2; cart = {}; payMethod = "hotel";
    my = null; waMsgs = []; alertStage = 0; noshowCount = 0; walkinIdx = 0;
    guide = {crowd:false, next:false, hold:false};
    renderAll();
    toast(lang === "ta" ? "↺ Demo reset aayiduchu — fresh lunch rush" : "↺ Demo reset — fresh lunch rush");
  });
  $("autoToggle").addEventListener("change", function(e){ setAuto(e.target.checked); });
  $("heroAuto").addEventListener("click", function(){
    if (!my){
      // pre-book the most-ordered dish so the full flow shows
      if (!cartCount()) cart[0] = partySize;
      joinQueue();
    }
    setAuto(true);
    document.getElementById("demo").scrollIntoView({behavior:"smooth"});
  });
  $("notifyToggle").addEventListener("change", function(e){
    toast(e.target.checked
      ? (lang === "ta" ? "🔔 WhatsApp alerts on" : "🔔 WhatsApp alerts on")
      : (lang === "ta" ? "🔕 Alerts off — neengale page paakanum" : "🔕 Alerts off — you'd have to keep checking the page"));
  });
  $("langEn").addEventListener("click", function(){ setLang("en"); });
  $("langTa").addEventListener("click", function(){ setLang("ta"); });

  $("guideClose").addEventListener("click", function(){
    $("demoGuide").style.display = "none";
    $("guideMini").style.display = "";
  });
  $("guideShow").addEventListener("click", function(){
    $("demoGuide").style.display = "";
    $("guideMini").style.display = "none";
  });
  $("guideStep").addEventListener("click", function(){
    var t = document.getElementById($("guideStep").getAttribute("data-target") || "hotels");
    if (t) t.scrollIntoView({behavior:"smooth", block:"start"});
  });

  ["roiCust","roiBill","roiWalk"].forEach(function(id){
    $(id).addEventListener("input", renderRoi);
  });

  $("copyPitch").addEventListener("click", function(){
    var msg = "Vanakkam sir 🙏 Naan Srinath. Unga hotel lunch queue-ku oru chinna system vechirukken — WaitLess.\n\n" +
      "• Customer office-la irundhe crowd check panni token edukalam\n" +
      "• Food pre-book pannalam, sold-out menu-la theriyum\n" +
      "• Token call panna table 5 nimisham hold, varala-na auto-cancel — table waste illa\n" +
      "• Staff-ku velai: table free aana “Next table” ore tap dhaan\n" +
      "• Customer app install panna thevai illa, QR scan podhum\n\n" +
      "First 3 lunch days FREE pilot-la try pannalam. Menu photo + tables count + WhatsApp number kudutha, 15 nimishathula setup panniduven. Pilot numbers paathu apram decide pannunga — lock-in illa.\n\n" +
      "Naalaikku lunch time-ku munnadi 10 nimisham demo kaatava?";
    function done(){
      toast(lang === "ta" ? "📋 Pitch copy aayiduchu — WhatsApp-la paste pannunga" : "📋 Pitch copied — paste it into WhatsApp");
    }
    if (navigator.clipboard && navigator.clipboard.writeText){
      navigator.clipboard.writeText(msg).then(done, function(){ fallbackCopy(msg, done); });
    } else {
      fallbackCopy(msg, done);
    }
  });
  function fallbackCopy(text, done){
    var ta = document.createElement("textarea");
    ta.value = text;
    ta.style.position = "fixed"; ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    try{ document.execCommand("copy"); done(); }
    catch(e){ toast(lang === "ta" ? "Copy aagala — pitch text-a manual-a copy pannunga" : "Copy failed — copy the pitch text manually"); }
    document.body.removeChild(ta);
  }

  /* sample QR for the standee (encodes an honest demo message) */
  (function initQr(){
    var el = $("standeeQr");
    var text = "WaitLess demo sample: this standee QR opens your hotel's lunch token page. No app download - token, menu pre-book, WhatsApp table alert, 5-minute hold.";
    if (window.QRCode){
      try{
        new window.QRCode(el, {text:text, width:150, height:150, correctLevel:window.QRCode.CorrectLevel.M});
        return;
      }catch(e){}
    }
    // fallback pattern if the QR library is blocked
    var c = document.createElement("canvas");
    c.width = c.height = 150;
    var ctx = c.getContext("2d"), n = 25, cell = 150 / n, seed = 42;
    ctx.fillStyle = "#fff"; ctx.fillRect(0,0,150,150);
    ctx.fillStyle = "#10231f";
    function rnd(){ seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; }
    for (var y = 0; y < n; y++) for (var x = 0; x < n; x++){
      if (rnd() > 0.52) ctx.fillRect(x*cell, y*cell, cell, cell);
    }
    [[0,0],[n-7,0],[0,n-7]].forEach(function(p){
      ctx.fillStyle = "#10231f"; ctx.fillRect(p[0]*cell, p[1]*cell, 7*cell, 7*cell);
      ctx.fillStyle = "#fff"; ctx.fillRect((p[0]+1)*cell, (p[1]+1)*cell, 5*cell, 5*cell);
      ctx.fillStyle = "#10231f"; ctx.fillRect((p[0]+2)*cell, (p[1]+2)*cell, 3*cell, 3*cell);
    });
    el.appendChild(c);
  })();

  renderAll();
})();