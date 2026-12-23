/* 果冻微信 · 懒加载模块：game
   由 build_app.py 从 src/ 的 @@CHUNK:game 标记抽取，不要手改。 */
/* =====================================================================
   果冻微信 · 游戏模块（P18 / I2~I5）基础包：大厅 / 牌桌 / 五子棋 / 象棋
   ---------------------------------------------------------------------
   拆包策略：本文件整体被 build_app.py 按 @@CHUNK 标记抽成 chunks/game.js
   （基础包）、chunks/gameddz.js（斗地主）、chunks/gamemahjong.js（麻将）。
   进入游戏大厅时先加载基础包；牌类开始对局时再按需加载对应规则包。
   函数都是全局声明，与主脚本共享作用域（同 moments chunk 的约定）。
   ===================================================================== */

  /* ---------------- 数据访问（全部走 RPC，客户端不直写表） ---------------- */
  function gCreate(game, scope, seatCount, conv){
    return api('/rest/v1/rpc/game_create', { method: 'POST', body: {
      p_game: game, p_scope: scope || 'real', p_seat_count: seatCount || null, p_conv: conv || null } });
  }
  function gJoin(p){
    return api('/rest/v1/rpc/game_join', { method: 'POST', body: {
      p_code: p.code || null, p_room: p.room || null, p_identity: p.identity || null } });
  }
  function gGet(roomId){
    return api('/rest/v1/rpc/game_get', { method: 'POST', body: { p_room: roomId } });
  }
  function gMove(roomId, ver, move){
    return api('/rest/v1/rpc/game_move', { method: 'POST', body: {
      p_room: roomId, p_expected_version: ver, p_move: move } });
  }
  function gAct(roomId, ver, action){
    return api('/rest/v1/rpc/game_act', { method: 'POST', body: {
      p_room: roomId, p_expected_version: ver, p_action: action } });
  }
  function gReady(roomId, ready){
    return api('/rest/v1/rpc/game_ready', { method: 'POST', body: { p_room: roomId, p_ready: !!ready } });
  }
  function gStart(roomId){
    return api('/rest/v1/rpc/game_start', { method: 'POST', body: { p_room: roomId } });
  }
  function gLeave(roomId){
    return api('/rest/v1/rpc/game_leave', { method: 'POST', body: { p_room: roomId } });
  }
  function gKick(roomId, seat){
    return api('/rest/v1/rpc/game_kick', { method: 'POST', body: { p_room: roomId, p_seat: seat } });
  }
  function gDissolve(roomId){
    return api('/rest/v1/rpc/game_dissolve', { method: 'POST', body: { p_room: roomId } });
  }
  function gRematch(roomId){
    return api('/rest/v1/rpc/game_rematch', { method: 'POST', body: { p_room: roomId } });
  }
  function gListMine(){
    return api('/rest/v1/rpc/game_list_mine', { method: 'POST', body: {} });
  }

  /* ---------------- 通用小工具 ---------------- */
  var GAME_DESC = {
    gomoku: '15×15 棋盘 · 2 人 · 先五子连珠者胜（无禁手）',
    chess: '标准走法 · 2 人 · 将死 / 困毙判负 · 每局各 1 次悔棋',
    ddz: '1 副 54 张 · 3 人 · 叫分 1-3 · 炸弹翻倍 · 春天翻倍',
    mahjong: '推倒胡 · 4 人 · 碰 / 杠 / 自摸 / 点炮 · 无番型'
  };
  var GAME_SOON = '';

  function gameSeatName(seatNo){
    if(seatNo === null || seatNo === undefined) return '对方';
    var seats = (S.game && S.game.seats) || [];
    var s = seats.filter(function(x){ return x.seat_no === seatNo; })[0];
    return s ? (s.name + (s.mine ? '（我）' : '')) : ('座位 ' + (seatNo + 1));
  }

  /* 牌桌内操作统一入口：防连点，出错统一提示并回头同步版本 */
  function gRun(fn){
    if(S.gameBusy) return Promise.resolve();
    S.gameBusy = true;
    return Promise.resolve().then(fn).catch(function(e){
      var msg = String((e && e.message) || e || '');
      if(/^stale$/i.test(msg)){
        toast('别人刚操作了一步，已同步');
        refreshGame().catch(function(){});
      }else if(/房间不存在/.test(msg)){
        stopGamePoll();
        S.game = null;
        toast('房间已解散');
        if(S.screen === 'gameroom') back();
      }else{
        toast(friendly(msg));
        refreshGame().catch(function(){});
      }
    }).then(function(){ S.gameBusy = false; });
  }

  /* ---------------- 在场状态（p20 / FR-1123）----------------
     只轮到的人心跳：turn_seat 变化时才启停 6s 定时器（记 S.gpTurn 去重，
     否则 refreshGame 每 2s 跑一次会把 interval 反复重置，心跳永远不触发）。
     心跳只能由被检测者自己写（切后台 JS 挂起 → 停更 → 别人超时判定）。
     服务端 game_ping 不校验 turn_seat —— 非轮到者切后台的 game_ping(false) 必须放行。
     修复（p21）：定时器因「离开牌桌屏 / 切后台」停下时，即使 turn 没变也必须重启，
     否则回到同一房间同一轮次时 gpSync 直接 return，心跳永不恢复 → 永远「暂时离开」。 */
  function gpStop(){
    if(S.gamePingT){ clearInterval(S.gamePingT); S.gamePingT = 0; }
  }
  function gpPing(active){
    if(!S.game || !S.game.room || !S.game.room.id) return;
    gamePing(S.game.room.id, active).catch(function(){});
  }
  function gpSync(turn){
    if(S.gpNoServer){
      /* 降级发生时清掉可能已启动的定时器（404 可能出现在第一次心跳之后） */
      gpStop();
      return;
    }
    if(!S.game || !S.game.room) return;
    /* 只认 turn 的变化；但定时器已停时必须重起（回牌桌 / 回前台后的恢复口） */
    if(turn === S.gpTurn && S.gamePingT) return;
    S.gpTurn = turn;
    gpStop();
    var my = S.game.room.my_seat;
    if(turn === null || turn === undefined || turn !== my) return;
    /* 轮到我：立即 ping 一次（消除「轮到瞬间旧时间戳被误判」），再起 6s 周期 */
    gpPing(true);
    S.gamePingT = setInterval(function(){
      if(!S.game || S.screen !== 'gameroom'){ gpStop(); return; }
      gpPing(true);
    }, 6000);
  }

  /* 轻量刷新：只更新座位徽章 / 等待文案，不重绘棋盘（重绘会打断动画） */
  function applyPresence(p){
    if(!p || !p.seats) return;
    S.gamePresence = p;
    if(S.screen !== 'gameroom') return;
    var seats = p.seats || [];
    seats.forEach(function(s){
      var nodes = document.querySelectorAll('.gseat[data-seat="' + s.seat_no + '"]');
      for(var i = 0; i < nodes.length; i++){
        nodes[i].classList.toggle('away', !s.active);
        var badge = nodes[i].querySelector('.gtagm.away');
        if(!s.active && !badge){
          var b = el('span', 'gtagm away', '暂时离开');
          nodes[i].appendChild(b);
        }else if(s.active && badge){
          badge.parentNode.removeChild(badge);
        }
      }
    });
    /* 等待文案：轮到离开方时改提示（回合不变，不自动跳过）；
       对方回来后必须改回正常文案，否则徽章消失了文案还挂着「暂时离开」 */
    var r = S.game && S.game.room;
    var sb = $('.gstatus');
    if(r && sb && r.turn_seat !== r.my_seat){
      var ts = seats.filter(function(x){ return x.seat_no === r.turn_seat; })[0];
      var verb = r.game_type === 'chess' ? '走棋' : (r.game_type === 'gomoku' ? '落子' : '操作');
      var lead = sb.childNodes && sb.childNodes[0];
      if(lead && lead.nodeType === 3){
        lead.nodeValue = (ts && !ts.active)
          ? ('等 ' + gameSeatName(r.turn_seat) + ' 回来（暂时离开）…')
          : ('等待 ' + gameSeatName(r.turn_seat) + ' ' + verb + '…');
      }
    }
  }
  function refreshPresence(){
    if(!S.game || !S.game.room || S.gpNoServer) return;
    gamePresence(S.game.room.id).then(applyPresence).catch(function(){});
  }
  /* 全站唯一 visibilitychange 在 app.js，由它分发到这里（铁律 14：不挂第二个监听器） */
  function onGameVisibility(hidden){
    if(!S.game || !S.game.room || S.screen !== 'gameroom') return;
    if(hidden){
      /* 切后台：无论轮没轮到都尽力标记一次（即使 interval 不在跑，也要让对方看到） */
      gpPing(false);
      gpStop();
    }else{
      /* 回前台：立即心跳 + 拉一次状态；座位的 turn 由随后的 refreshGame 重新同步 */
      gpPing(true);
      refreshPresence();
      S.gpTurn = null;
    }
  }

  /* ---------------- 牌桌轮询 / 实时 ---------------- */
  function stopGamePoll(){
    if(S.gameT){ clearInterval(S.gameT); S.gameT = 0; }
    if(S.gameChatRtT){ clearTimeout(S.gameChatRtT); S.gameChatRtT = 0; }
    gpStop();
    S.gpTurn = null;
    S.gamePresence = null;
    S.gameChat = [];
  }

  function startGamePoll(){
    stopGamePoll();
    /* 2s 一次：real 房有 realtime 即时刷（rt 触发 gameRtChange），anon 房被 RLS 过滤
       → 全靠这个轮询（与设计 §3.3 的 2s 口径一致）。 */
    S.gameT = setInterval(function(){
      if(document.hidden || !S.game || S.screen !== 'gameroom') return;
      refreshGame().catch(function(e){
        if(/房间不存在/.test(String(e && e.message))){
          stopGamePoll(); S.game = null;
          toast('房间已解散');
          if(S.screen === 'gameroom') back();
        }
      });
    }, 2000);
  }

  function refreshGame(){
    if(!S.game || !S.game.room) return Promise.resolve();
    var rid = S.game.room.id;
    return gGet(rid).then(function(res){
      if(!S.game || S.game.room.id !== rid) return;
      if(!res || !res.room) throw new Error('房间不存在或已解散');
      var old = S.game.room;
      /* 并发 gGet 可能乱序返回旧版本：绝不回退本地状态，
         否则落子带旧 version 拿到 stale，表现就是「点了几秒没反应」 */
      if(res.room.version < old.version) return old;
      var changed = JSON.stringify(S.game) !== JSON.stringify(res);
      S.game = res;
      if(changed) S.gameSel = {};
      if(res.room.scope === 'anon' && !anonModeOn()){
        try{ setMode('anon', true); }catch(e){}
      }
      /* 只有状态真变了才重绘：2s 轮询空转不再重建棋盘 DOM（点击不会被吞） */
      if(S.screen === 'gameroom' && changed) renderGameRoom();
      /* 在场状态：turn 变化才启停心跳；每次同步也刷新一次座位状态（回前台靠它恢复） */
      gpSync(res.room.turn_seat);
      refreshPresence();
      refreshGameChat();
      return res;
    });
  }

  /* Realtime 回调（app.js 的 rtOnChange 转发）：同一房间的变更节流 150ms 拉一次 */
  function gameRtChange(d){
    if(!S.game || !S.game.room || S.screen !== 'gameroom') return;
    var rid = S.game.room.id;
    var row = d.record || d.new || d.old || {};
    if(d.table === 'game_rooms' && String(row.id) !== String(rid)) return;
    if(d.table === 'game_seats' && String(row.room_id) !== String(rid)) return;
    if(d.table === 'game_chat' && String(row.room_id) !== String(rid)) return;
    /* game_chat 变更只刷局内聊天区，不碰棋盘（150ms 节流） */
    if(d.table === 'game_chat'){
      if(S.gameChatRtT) return;
      S.gameChatRtT = setTimeout(function(){
        S.gameChatRtT = 0;
        refreshGameChat();
      }, 150);
      return;
    }
    /* game_seats 变更（含心跳写 active_at）走轻量分支：300ms 节流只刷座位徽章，
       不调 refreshGame —— 否则每次心跳都全量 renderGameRoom 把棋盘动画打断。 */
    if(d.table === 'game_seats'){
      if(S.gpRtT) return;
      S.gpRtT = setTimeout(function(){
        S.gpRtT = 0;
        refreshPresence();
      }, 300);
      return;
    }
    if(S._gameRtT) return;
    S._gameRtT = setTimeout(function(){
      S._gameRtT = 0;
      refreshGame().catch(function(){});
    }, 150);
  }

  /* ---------------- 游戏大厅 ---------------- */
  function openGameHall(from){
    S.gameFrom = 'hall';
    goPage('gamehall', from || 'discover');
    S.gameList = S.gameList || [];
    renderGameHall();
    loadGameList();
  }

  function loadGameList(){
    return gListMine().then(function(list){
      S.noGame = false;
      S.gameList = list || [];
      if(S.screen === 'gamehall') renderGameList();
      return S.gameList;
    }).catch(function(e){
      var msg = String((e && e.message) || '');
      if(e && (e.status === 404 || e.status === 400 || /game_list_mine|does not exist|schema/i.test(msg))){
        S.noGame = true;
        if(S.screen === 'gamehall') renderGameHall();
      }
      return [];
    });
  }

  function renderGameHall(){
    var box = $('#gameHallBody'); if(!box) return;
    box.innerHTML = '';
    if(S.noGame){
      box.appendChild(el('div', 'gloading', '游戏大厅还没开通\n需要先在数据库执行 p18_game.sql 迁移'));
      box.querySelector('.gloading').style.whiteSpace = 'pre-line';
      return;
    }
    var anon = anonModeOn();
    box.appendChild(el('div', 'gtopbar', anon ? '🔒 匿名模式 · 只能开 / 看到匿名局，座位上只显示马甲'
                                               : '实名模式 · 当前只能开 / 看到实名局（切到匿名模式可开匿名局）'));

    /* FR-1124 好友直邀入口：选好友 → 自动建单聊 → 发卡片 → 直接进桌 */
    var invBar = el('div', 'giaddbar');
    var invBtn = el('div', 'giadd', '＋ 邀请好友一起玩');
    invBtn.id = 'btnHallInvite';
    invBtn.addEventListener('click', function(){ openGameInvitePicker('hall'); });
    invBar.appendChild(invBtn);
    box.appendChild(invBar);

    var games = [
      { id: 'gomoku',  name: '五子棋',     ico: '⚫', bg: 'var(--lime)',   desc: '15×15 · 2 人 · 五连即胜',        rule: '15×15 棋盘，无禁手，先连成五子者胜；下满判和。' },
      { id: 'chess',   name: '中国象棋',   ico: '♟️', bg: 'var(--yellow)', desc: '标准走法 · 将死 / 困毙判负',     rule: '标准走法，不能送将；将死或困毙判负；每局各有 1 次悔棋。' },
      { id: 'ddz',     name: '斗地主',     ico: '🃏', bg: 'var(--sky)',    desc: '3 人 · 叫分 1-3 · 炸弹翻倍',     rule: '叫分 1-3 定地主；单/对/三/顺子/连对/飞机/四带二/炸弹/王炸；计分 = 叫分 × 2^炸弹数，春天 ×2。' },
      { id: 'mahjong', name: '推倒胡麻将', ico: '🀄', bg: 'var(--pink)',   desc: '4 人 · 碰杠 · 自摸 / 点炮',      rule: '推倒胡（无番）：平胡/碰碰胡/七对/自摸/杠上开花；可碰、可明杠暗杠、不吃；自摸每家付 1 分，点炮放炮者付 2 分。' }
    ];
    var grid = el('div', 'ggrid');
    games.forEach(function(g){
      var card = el('div', 'gcard');
      card.dataset.game = g.id;
      var ic = el('div', 'gico', g.ico); ic.style.background = g.bg;
      card.appendChild(ic);
      card.appendChild(el('div', 'gname', g.name));
      card.appendChild(el('div', 'gdesc', g.desc));
      card.appendChild(el('div', 'gtag', anon ? '匿名局' : '实名局'));
      card.addEventListener('click', function(){ askCreateGame(g, anon ? 'anon' : 'real'); });
      grid.appendChild(card);
    });
    box.appendChild(grid);

    /* 输入房号加入 */
    var jc = el('div', 'gjoin');
    var inp = el('input', 'gjcode');
    inp.id = 'iGameCode';
    inp.placeholder = '输入 6 位房号加入';
    inp.maxLength = 6;
    inp.setAttribute('autocapitalize', 'characters');
    inp.setAttribute('autocomplete', 'off');
    var jb = el('button', 'gjoinbtn', '加入');
    jb.id = 'btnGameJoin';
    jb.type = 'button';
    jb.addEventListener('click', function(){
      var code = String(inp.value || '').trim();
      if(!code) { toast('先输入房号'); return; }
      joinGameByCode(code, anon ? 'anon' : 'real');
    });
    jc.appendChild(inp); jc.appendChild(jb);
    box.appendChild(jc);

    box.appendChild(el('div', 'gsec', '我的牌桌'));
    var listBox = el('div', 'grooms');
    listBox.id = 'gameRoomList';
    box.appendChild(listBox);
    renderGameList();
  }

  function renderGameList(){
    var box = $('#gameRoomList'); if(!box) return;
    box.innerHTML = '';
    var anon = anonModeOn();
    var list = (S.gameList || []).filter(function(r){ return (r.scope === 'anon') === anon; });
    if(!list.length){
      box.appendChild(el('div', 'gempty', anon ? '还没有匿名牌桌，点上面开一桌吧' : '还没有牌桌，点上面开一桌吧'));
      return;
    }
    list.forEach(function(r){
      var row = el('div', 'grow');
      row.appendChild(el('div', 'grow-ico', GAME_ICONS[r.game_type] || '🎮'));
      var mid = el('div', 'grow-mid');
      mid.appendChild(el('div', 'grow-ttl', (GAME_NAMES[r.game_type] || r.game_type) + ' · 房号 ' + r.code));
      var stTxt = r.status === 'waiting' ? ('等待中 ' + r.filled + '/' + r.seat_count)
                : (r.status === 'playing' ? '对局中' : '已结束');
      mid.appendChild(el('div', 'grow-sub', stTxt + (r.is_host ? ' · 我是房主' : '') + (r.scope === 'anon' ? ' · 匿名局' : '')));
      row.appendChild(mid);
      row.appendChild(el('div', 'chev', '›'));
      row.addEventListener('click', function(){ openGameRoom(r.id, 'hall'); });
      box.appendChild(row);
    });
  }

  function askCreateGame(g, scope){
    openSheet([
      { label: '开一桌' + g.name + '（' + (scope === 'anon' ? '匿名局' : '实名局') + '）', fn: function(){ createGame(g.id, scope); } },
      { label: g.name + '：' + g.rule, ghost: true }
    ]);
  }

  function createGame(game, scope){
    if(S.gameBusy) return;
    S.gameBusy = true;
    gCreate(game, scope).then(function(res){
      S.gameBusy = false;
      if(!res || !res.room_id) throw new Error('建房失败');
      openGameRoom(res.room_id, 'hall');
    }).catch(function(e){
      S.gameBusy = false;
      toast(friendly((e && e.message) || '建房失败'));
    });
  }

  function joinGameByCode(code, identity){
    code = String(code || '').trim().toUpperCase();
    if(code.length < 4){ toast('请输入 6 位房号'); return; }
    if(S.gameBusy) return;
    S.gameBusy = true;
    gJoin({ code: code, identity: identity || (anonModeOn() ? 'anon' : 'real') }).then(function(res){
      S.gameBusy = false;
      if(!res || !res.room_id) throw new Error('加入失败');
      if(res.scope === 'anon' && !anonModeOn()){ try{ setMode('anon', true); }catch(e){} }
      openGameRoom(res.room_id, 'hall');
    }).catch(function(e){
      S.gameBusy = false;
      toast(friendly((e && e.message) || '加入失败'));
    });
  }

  /* ---------------- 会话内「+ → 一起玩」：建房 + 发邀请卡片 ---------------- */
  function openGameInvite(){
    if(!S.cur) return;
    if(S.cur.scope === 'anon'){ toast('匿名会话暂不支持邀请卡片，去游戏大厅开匿名桌吧'); return; }
    var order = ['gomoku', 'chess', 'ddz', 'mahjong'];
    var items = order.map(function(gid){
      var n = gid === 'ddz' ? '3 人' : (gid === 'mahjong' ? '4 人' : '2 人');
      return { label: '一起玩 · ' + GAME_NAMES[gid] + '（' + n + '）', fn: function(){ inviteCreateInConv(S.cur ? S.cur.id : '', gid); } };
    });
    openSheet(items);
  }

  function inviteCreateInConv(cid, gid){
    if(!cid || S.gameBusy) return;
    S.gameBusy = true;
    gCreate(gid, 'real', null, cid).then(function(res){
      if(!res || !res.room_id) throw new Error('建房失败');
      var payload = JSON.stringify({ room: res.room_id, code: res.code, game: gid, scope: 'real' });
      return postMessage(cid, payload, uuid(), 'game_invite').then(function(row){
        S.gameBusy = false;
        if(row){ try{ addMsg(row, true); scrollBottom(); }catch(e){} }
        toast('牌桌卡片已发到聊天里，点卡片就能入座');
        loadConvs().then(renderConvs).catch(function(){});
      }, function(e){ S.gameBusy = false; throw e; });
    }).catch(function(e){
      S.gameBusy = false;
      toast(friendly((e && e.message) || '建房失败'));
    });
  }

  /* ---------------- 好友直邀（p20 / FR-1124）----------------
     选好友 → 每人 get_or_create_direct → 用第一个 cid 建房 → 逐个发 game_invite 卡片 → 房主进桌。
     get_or_create_direct 与 game_create 都已存在，这里只是「批量编排」，不改卡片渲染/入座逻辑。
     并发限制 5：Promise.all 硬并发会把 Supabase 请求打满，分批串行。
     部分失败不回滚：发出去 N 张算 N 张，失败的那个给 toast 重试，不删已建的会话。 */
  function batchMap(items, worker, size){
    size = size || 5;
    var out = [], i = 0;
    function next(){
      if(i >= items.length) return Promise.resolve();
      var slice = items.slice(i, i + size);
      i += size;
      return Promise.all(slice.map(worker)).then(function(rs){ out = out.concat(rs); return next(); });
    }
    return next().then(function(){ return out; });
  }

  function sendGameInvites(uids, gameId, scope, existingRoom){
    if(!uids || !uids.length) return Promise.resolve({ ok: 0, fail: 0, roomId: null });
    scope = scope || 'real';
    var cids = [];
    var failed = 0;
    /* 1) 每个好友建/取单聊（双账本 scope 由 RPC 处理） */
    return batchMap(uids, function(uid){
      return api('/rest/v1/rpc/get_or_create_direct', { method: 'POST', body: {
        p_other: uid, p_scope: scope } }).then(function(cid){
          if(cid) cids.push(cid); else failed++;
          return cid;
        }).catch(function(){ failed++; return null; });
    }, 5).then(function(){
      if(!cids.length) throw new Error('会话没建起来，请重试');
      /* 2) 牌桌内邀请复用当前房间（不另建）；大厅邀请才建房 */
      if(existingRoom && existingRoom.id){
        return { room_id: existingRoom.id, code: existingRoom.code };
      }
      return gCreate(gameId, scope, null, cids[0]);
    }).then(function(res){
      if(!res || !res.room_id) throw new Error('建房失败');
      var payload = JSON.stringify({ room: res.room_id, code: res.code, game: gameId, scope: scope });
      /* 3) 逐个发卡片，部分失败不回滚 */
      return batchMap(cids, function(cid){
        return postMessage(cid, payload, uuid(), 'game_invite').then(function(row){
          if(row){ try{ addMsg(row, true); }catch(e){} }
          return true;
        }).catch(function(){ failed++; return false; });
      }, 5).then(function(sent){
        return { ok: sent.filter(Boolean).length, fail: failed, roomId: res.room_id, code: res.code };
      });
    });
  }

  /* 打开直邀选人屏：from = 'hall' | 'gameroom' */
  function openGameInvitePicker(from){
    if(!S.friends || !S.friends.length){
      toast('还没有好友，先加几位再邀请');
      return;
    }
    S.inviteSel = {};
    S.inviteGame = S.game && S.game.room ? S.game.room.game_type : 'gomoku';
    var baseLimit = (S.inviteGame === 'gomoku' || S.inviteGame === 'chess') ? 1 : (S.inviteGame === 'ddz' ? 2 : 3);
    /* 牌桌内邀请：上限 = 当前房间空位数；大厅邀请：上限 = 游戏默认空位数 */
    if(from === 'gameroom' && S.game && S.game.room){
      var filled = (S.game.seats || []).length;
      S.inviteLimit = Math.max(0, (S.game.room.seat_count || baseLimit + 1) - filled);
      if(S.inviteLimit === 0){ toast('这桌已经坐满了'); return; }
    }else{
      S.inviteLimit = baseLimit;
    }
    S.inviteFrom = from || 'hall';
    var ttl = $('#giTitle');
    if(ttl) ttl.textContent = (from === 'gameroom' ? '邀请好友入座' : '邀请好友一起玩');
    goPage('gameinvite', from === 'gameroom' ? 'gameroom' : 'gamehall');
    renderGameInviteList();
  }

  function doGameInvite(){
    var uids = Object.keys(S.inviteSel || {});
    if(!uids.length){ toast('至少选一位好友'); return Promise.resolve(); }
    if(!S.inviteGame){ toast('先选一个游戏'); return Promise.resolve(); }
    var scope = anonModeOn() ? 'anon' : 'real';
    var btn = $('#btnGameInviteOk');
    if(btn) btn.style.pointerEvents = 'none';
    S.gameBusy = true;
    var existing = (S.inviteFrom === 'gameroom' && S.game && S.game.room) ? S.game.room : null;
    return sendGameInvites(uids, S.inviteGame, scope, existing).then(function(r){
      S.gameBusy = false;
      if(btn) btn.style.pointerEvents = '';
      toast('邀请已发出 ' + r.ok + ' 份' + (r.fail ? '，' + r.fail + ' 份失败可重试' : ''));
      loadConvs().then(renderConvs).catch(function(){});
      if(r.roomId && S.inviteFrom === 'hall'){
        openGameRoom(r.roomId, 'hall');
      }else if(S.inviteFrom === 'gameroom'){
        back();
      }
    }).catch(function(e){
      S.gameBusy = false;
      if(btn) btn.style.pointerEvents = '';
      toast(friendly((e && e.message) || '邀请失败'));
    });
  }

  /* 点邀请卡片：加入 / 回到这桌 */
  function gameOpenInvite(m){
    var o = parseGameInvite(m && m.content);
    if(!o){ toast('这张邀请卡片坏掉了'); return; }
    if(S.gameBusy) return;
    S.gameBusy = true;
    gJoin({ room: o.room, code: o.code, identity: o.scope === 'anon' ? 'anon' : 'real' }).then(function(res){
      S.gameBusy = false;
      if(!res || !res.room_id) throw new Error('加入失败');
      if(res.scope === 'anon' && !anonModeOn()){ try{ setMode('anon', true); }catch(e){} }
      openGameRoom(res.room_id, 'chat');
    }).catch(function(e){
      S.gameBusy = false;
      toast(friendly((e && e.message) || '加入失败'));
    });
  }

  /* ---------------- 牌桌页面 ---------------- */
  function openGameRoom(rid, from){
    if(!rid) return;
    /* 清掉上一桌的轮询 / 心跳 / 在场 / 聊天缓存：
       否则同一房间同一轮次返回时 gpTurn 仍是旧值，心跳再也不会启动 */
    stopGamePoll();
    S.gameFrom = from || 'hall';
    S.game = null;
    S.gameBusy = false;
    S.gameSel = { cards: {} };
    S.gameAutoDrawV = -1;
    goPage('gameroom', from === 'chat' ? 'chat' : 'discover');
    var t = $('#gameRoomTitle'); if(t) t.textContent = '牌桌';
    var box = $('#gameRoomBody');
    if(box){ box.innerHTML = ''; box.appendChild(el('div', 'gloading', '进入牌桌…')); }
    gGet(rid).then(function(res){
      if(S.screen !== 'gameroom') return;
      S.game = res;
      if(res.room && res.room.scope === 'anon' && !anonModeOn()){ try{ setMode('anon', true); }catch(e){} }
      gpPing(true);
      renderGameRoom();
      /* startGamePoll 内部会先 stopGamePoll，必须先于 gpSync，否则刚启的心跳被清掉 */
      startGamePoll();
      gpSync(res.room && res.room.turn_seat);
      refreshPresence();
      refreshGameChat();
    }).catch(function(e){
      if(S.screen !== 'gameroom') return;
      if(box){
        box.innerHTML = '';
        box.appendChild(el('div', 'gloading', friendly((e && e.message) || '进不去这桌')));
        var bk = el('button', 'gbtn', '返回大厅');
        bk.type = 'button';
        bk.style.margin = '0 auto'; bk.style.display = 'block'; bk.style.maxWidth = '180px';
        bk.addEventListener('click', function(){ back(); });
        box.appendChild(bk);
      }
    });
  }

  function renderGameRoom(){
    var box = $('#gameRoomBody'); if(!box || !S.game || !S.game.room) return;
    var r = S.game.room;
    var t = $('#gameRoomTitle');
    if(t) t.textContent = (r.status === 'waiting' ? '房间 ' : '') + (GAME_NAMES[r.game_type] || '游戏') + ' · ' + r.code;
    box.innerHTML = '';
    /* FR-1124 牌桌内邀请入口：选好友 → 往当前房间发卡片 → 留在牌桌等 */
    var invBar = el('div', 'giaddbar');
    var invBtn = el('div', 'giadd', '＋ 邀请好友');
    invBtn.id = 'btnRoomInvite';
    invBtn.addEventListener('click', function(){ openGameInvitePicker('gameroom'); });
    invBar.appendChild(invBtn);
    box.appendChild(invBar);
    if(r.scope === 'anon') box.appendChild(el('div', 'gtopbar', '🔒 匿名局 · 匿名座位只显示马甲，点不动资料'));
    if(r.status === 'waiting'){
      renderGameWaiting(box);
    }else if(r.status === 'playing'){
      if(r.game_type === 'gomoku') renderGomoku(box);
      else if(r.game_type === 'chess') renderChess(box);
      else if(r.game_type === 'ddz'){
        if(typeof renderDdz === 'function') renderDdz(box);
        else{
          box.appendChild(el('div', 'gloading', '发牌中…'));
          withChunk('gameddz', function(){ if(S.screen === 'gameroom' && S.game) renderGameRoom(); })
            .catch(function(){ toast('斗地主模块没加载出来，检查下网络再试'); });
        }
      }else if(r.game_type === 'mahjong'){
        if(typeof renderMahjong === 'function') renderMahjong(box);
        else{
          box.appendChild(el('div', 'gloading', '发牌中…'));
          withChunk('gamemahjong', function(){ if(S.screen === 'gameroom' && S.game) renderGameRoom(); })
            .catch(function(){ toast('麻将模块没加载出来，检查下网络再试'); });
        }
      }
      renderGameChat(box);
    }else{
      renderGameDone(box);
    }
    /* 重绘后把已缓存的在场状态贴回去（不重绘会丢徽章；这里只改 class/徽章，不重画棋盘） */
    if(S.gamePresence) applyPresence(S.gamePresence);
  }

  /* 等待开局：房号 / 座位 / 准备 / 开始 / 离开 */
  function renderGameWaiting(box){
    var g = S.game, r = g.room, seats = g.seats || [];
    var top = el('div', 'groom-top');
    var bar = el('div', 'gcodebar');
    bar.appendChild(el('div', 'gcode-val', r.code));
    bar.appendChild(el('div', 'gscope' + (r.scope === 'anon' ? ' anon' : ''), r.scope === 'anon' ? '匿名局' : '实名局'));
    var cp = el('div', 'gcopy', '复制房号');
    cp.addEventListener('click', function(){ copyText(r.code); });
    bar.appendChild(cp);
    top.appendChild(bar);
    top.appendChild(el('div', 'gtopbar', GAME_DESC[r.game_type] || ''));
    box.appendChild(top);

    var grid = el('div', 'gseats');
    for(var i = 0; i < r.seat_count; i++){
      var s = seats.filter(function(x){ return x.seat_no === i; })[0];
      if(!s){ grid.appendChild(el('div', 'gseat empty', '等待加入…')); continue; }
      var cell = el('div', 'gseat');
      cell.dataset.seat = i;
      var av = avaImg(s.avatar); av.className = 'gava';
      cell.appendChild(av);
      var mid = el('div', 'gseat-mid');
      mid.appendChild(el('div', 'gseat-nm', s.name + (s.mine ? '（我）' : '')));
      var tags = el('div', 'gseat-tags');
      if(s.seat_no === r.host_seat) tags.appendChild(el('span', 'gtagm host', '房主'));
      if(s.is_anon) tags.appendChild(el('span', 'gtagm anon', '匿名'));
      if(s.ready) tags.appendChild(el('span', 'gtagm ready', '已准备'));
      else tags.appendChild(el('span', 'gtagm', '未准备'));
      mid.appendChild(tags);
      cell.appendChild(mid);
      if(r.is_host && s.seat_no !== r.host_seat){
        (function(seat){
          var del = el('div', 'gdel', '✕');
          del.addEventListener('click', function(ev){
            ev.stopPropagation();
            askConfirm('请 ' + seat.name + ' 离开这桌？', '', '请离', function(){
              gRun(function(){ return gKick(r.id, seat.seat_no).then(refreshGame); });
            });
          });
          cell.appendChild(del);
        })(s);
      }
      grid.appendChild(cell);
    }
    box.appendChild(grid);
    fillImgIn(grid);

    var acts = el('div', 'gacts');
    var mine = seats.filter(function(x){ return x.mine; })[0];
    if(r.is_host){
      var allReady = seats.length === r.seat_count && seats.every(function(x){ return x.ready; });
      var sb = el('button', 'gbtn primary' + (allReady ? '' : ' off'), '开始游戏');
      sb.type = 'button';
      if(allReady) sb.addEventListener('click', function(){ gRun(function(){ return gStart(r.id).then(refreshGame); }); });
      acts.appendChild(sb);
    }else{
      var isReady = !!(mine && mine.ready);
      var rb = el('button', 'gbtn ' + (isReady ? '' : 'green'), isReady ? '取消准备' : '准备');
      rb.type = 'button';
      rb.addEventListener('click', function(){ gRun(function(){ return gReady(r.id, !isReady).then(refreshGame); }); });
      acts.appendChild(rb);
    }
    var lb = el('button', 'gbtn', r.is_host ? '解散房间' : '离开房间');
    lb.type = 'button';
    lb.addEventListener('click', function(){
      askConfirm(r.is_host ? '解散这桌？' : '离开这桌？', '', r.is_host ? '解散' : '离开', function(){
        gRun(function(){
          return (r.is_host ? gDissolve(r.id) : gLeave(r.id)).then(function(){
            S.game = null; stopGamePoll();
            goScreen('gamehall');
            if(typeof renderGameHall === 'function'){ renderGameHall(); loadGameList(); }
          });
        });
      });
    });
    acts.appendChild(lb);
    box.appendChild(acts);
    box.appendChild(el('div', 'gtopbar', '把房号告诉好友，对方在游戏大厅输入房号就能入座'));
  }

  /* 局内临时聊天室（p21）：消息只存 game_chat，随房间解散级联消失，
     绝不进 messages 表、不推到微信消息窗口；实名/匿名桌一律可见。 */
  var GAME_QUICK_PHRASES = ['快点呀~', '好棋！', '手下留情', '哈哈哈'];
  function renderGameChat(box){
    if(S.noGameChat) return;
    var wrap = el('div', 'gchat');
    wrap.id = 'gameChatBox';
    wrap.appendChild(el('div', 'gchat-hd', '牌桌小聊天 · 仅本局可见，随房间解散消失'));
    var list = el('div', 'gchat-list');
    list.id = 'gameChatList';
    wrap.appendChild(list);
    paintGameChatList();
    var quick = el('div', 'gchat-quick');
    GAME_QUICK_PHRASES.forEach(function(txt){
      var b = el('div', 'gqbtn', txt);
      b.addEventListener('click', function(){ doGameChatSend(txt); });
      quick.appendChild(b);
    });
    wrap.appendChild(quick);
    var row = el('div', 'gchat-input');
    var inp = el('input', 'gchat-ipt');
    inp.id = 'gameChatInput'; inp.placeholder = '说句短话…'; inp.maxLength = 60;
    inp.setAttribute('autocomplete', 'off');
    var send = el('button', 'gchat-send', '发送');
    send.id = 'btnGameChatSend'; send.type = 'button';
    send.addEventListener('click', function(){ doGameChatSend(inp.value); });
    inp.addEventListener('keydown', function(ev){ if(ev.key === 'Enter') doGameChatSend(inp.value); });
    row.appendChild(inp); row.appendChild(send);
    wrap.appendChild(row);
    box.appendChild(wrap);
  }
  function paintGameChatList(){
    var list = $('#gameChatList'); if(!list) return;
    list.innerHTML = '';
    var msgs = S.gameChat || [];
    if(!msgs.length){ list.appendChild(el('div', 'gchat-empty', '点快捷语，或说句话～')); return; }
    msgs.slice(-30).forEach(function(m){
      var row = el('div', 'gchat-msg' + (m.mine ? ' me' : ''));
      row.appendChild(el('span', 'gchat-nm', (m.name || '玩家') + '：'));
      row.appendChild(el('span', 'gchat-tx', m.text));
      list.appendChild(row);
    });
    list.scrollTop = list.scrollHeight;
  }
  function refreshGameChat(){
    if(!S.game || !S.game.room || S.noGameChat) return Promise.resolve();
    var rid = S.game.room.id;
    return gameChatList(rid).then(function(rows){
      if(!S.game || S.game.room.id !== rid) return;
      S.gameChat = rows || [];
      paintGameChatList();
    });
  }
  function gameChatRtChange(d){
    if(!S.game || !S.game.room || S.noGameChat) return;
    var rec = d.record || d.new || {};
    if(String(rec.room_id) !== String(S.game.room.id)) return;
    refreshGameChat();
  }
  function doGameChatSend(txt){
    var r = S.game && S.game.room;
    if(!r || S.noGameChat) return;
    txt = String(txt || '').trim();
    if(!txt){ toast('说点什么吧'); return; }
    gameChatSend(r.id, txt).then(function(row){
      if(!S.game || S.game.room.id !== r.id) return;
      if(row){ S.gameChat = (S.gameChat || []).concat([row]); paintGameChatList(); }
      var inp = $('#gameChatInput'); if(inp) inp.value = '';
      refreshGameChat();
    }).catch(function(e){ toast(friendly((e && e.message) || '发送失败')); });
  }

  /* 结算页 */
  function renderGameDone(box){
    var g = S.game, r = g.room, res = r.result || {}, seats = g.seats || [];
    var card = el('div', 'gresult');
    var ico = '🎉', ttl = '本局结束', sub = '';
    if(r.game_type === 'gomoku' || r.game_type === 'chess'){
      if(res.draw){ ico = '🤝'; ttl = '和棋'; sub = '势均力敌～'; }
      else{
        var wSeat = seats.filter(function(x){ return x.seat_no === res.winner; })[0];
        var isMine = !!(wSeat && wSeat.mine);
        ico = isMine ? '🏆' : '🎯';
        ttl = (wSeat ? wSeat.name : '对方') + (r.game_type === 'gomoku'
          ? (res.reason === 'open_four' ? ' 活四 / 双四锁定胜局！' : ' 五子连珠获胜！')
          : ' 获胜！');
        if(r.game_type === 'chess'){
          var rm = { checkmate: '将死', stalemate: '困毙', resign: '认输' }[res.reason] || '终局';
          sub = '原因：' + rm;
        }else if(r.game_type === 'gomoku' && res.reason === 'open_four'){
          sub = '活四 / 双四必胜形，对方无法一手同时封堵';
        }
      }
    }else if(r.game_type === 'ddz'){
      var llSeat = seats.filter(function(x){ return x.seat_no === res.landlord; })[0];
      var iAmLL = !!(llSeat && llSeat.mine);
      var iWin = (res.winner_side === 'landlord') ? iAmLL : !iAmLL;
      ico = iWin ? '🏆' : '💪';
      ttl = res.winner_side === 'landlord' ? '地主赢啦！' : '农民赢啦！';
      sub = '地主：' + (llSeat ? llSeat.name : '?') + ' · 叫分 ' + (res.bid || 1) + ' · 炸弹 ' + (res.bombs || 0)
          + (res.spring ? ' · 春天×2' : '') + ' · 单倍 ' + (res.amt || 1) + ' 分';
    }else if(r.game_type === 'mahjong'){
      if(res.draw){ ico = '🤝'; ttl = '流局'; sub = '牌摸完了，没有人胡'; }
      else{
        var w2 = seats.filter(function(x){ return x.seat_no === res.winner; })[0];
        var f2 = seats.filter(function(x){ return x.seat_no === res.from; })[0];
        var iWin2 = !!(w2 && w2.mine);
        ico = iWin2 ? '🀄' : '💪';
        ttl = w2 ? (w2.name + (res.zimo ? (res.gang_flag ? ' 杠上开花自摸！' : ' 自摸！')
                                         : (' 胡了 ' + (f2 ? f2.name : '?') + ' 的炮！'))) : '本局结束';
        sub = res.zimo ? '自摸：每家付 1 分' : '点炮：放炮者付 2 分';
      }
    }
    card.appendChild(el('div', 'gres-ico', ico));
    card.appendChild(el('div', 'gres-ttl', ttl));
    if(sub) card.appendChild(el('div', 'gres-sub', sub));

    var scores = res.scores || null;
    var list = el('div', 'gscore-list');
    if(scores && seats.length){
      seats.forEach(function(s){
        var v = scores[s.seat_no];
        if(v === undefined || v === null) return;
        var row = el('div', 'gscore-row' + (s.mine ? ' me' : ''));
        row.appendChild(el('div', '', s.name + (s.mine ? '（我）' : '') + (res.winner === s.seat_no ? ' 🏆' : '')));
        row.appendChild(el('div', v > 0 ? 'plus' : (v < 0 ? 'minus' : ''), (v > 0 ? '+' : '') + v));
        list.appendChild(row);
      });
    }else if(r.game_type === 'gomoku' || r.game_type === 'chess'){
      seats.forEach(function(s){
        var isWin = res.winner === s.seat_no;
        var row = el('div', 'gscore-row' + (s.mine ? ' me' : ''));
        row.appendChild(el('div', '', s.name + (s.mine ? '（我）' : '')));
        row.appendChild(el('div', isWin ? 'plus' : 'minus',
          isWin ? '获胜 🏆' : (res.draw ? '平局' : '再接再厉')));
        list.appendChild(row);
      });
    }
    if(list.children.length) card.appendChild(list);
    /* 结算页先看最终局面与最后一步，再弹结果，避免「看不到最后一子就没了」 */
    if(r.game_type === 'gomoku' || r.game_type === 'chess'){
      S.gameSel = {};
      var finalWrap = el('div', 'gfinalboard');
      finalWrap.appendChild(el('div', 'gfinal-hd', '最终局面 · 红圈为最后一步'));
      if(r.game_type === 'gomoku') renderGomoku(finalWrap);
      else renderChess(finalWrap);
      box.appendChild(finalWrap);
    }
    box.appendChild(card);

    var acts = el('div', 'gacts');
    if(r.is_host){
      var rb = el('button', 'gbtn primary', '再来一局');
      rb.type = 'button';
      rb.addEventListener('click', function(){ gRun(function(){ return gRematch(r.id).then(refreshGame); }); });
      acts.appendChild(rb);
    }
    var hb = el('button', 'gbtn green', '返回大厅');
    hb.type = 'button';
    hb.addEventListener('click', function(){
      gRun(function(){
        return gLeave(r.id).catch(function(){}).then(function(){
          S.game = null; stopGamePoll();
          goScreen('gamehall');
          if(typeof renderGameHall === 'function'){ renderGameHall(); loadGameList(); }
        });
      });
    });
    acts.appendChild(hb);
    var db = el('button', 'gbtn', '解散房间');
    db.type = 'button';
    db.addEventListener('click', function(){
      askConfirm('解散这桌？', '所有人的牌桌与局内聊天都会关闭', '解散', function(){
        gRun(function(){
          return gDissolve(r.id).then(function(){
            S.game = null; stopGamePoll();
            goScreen('gamehall');
            if(typeof renderGameHall === 'function'){ renderGameHall(); loadGameList(); }
          });
        });
      });
    });
    acts.appendChild(db);
    box.appendChild(acts);
    box.appendChild(el('div', 'gtopbar', '再来一局：原班原位，清空上一局状态等大家重新准备'));
  }

  /* 对局中的玩家条（五子棋 / 象棋通用） */
  function gamePlayersBar(kind){
    var r = S.game.room, seats = S.game.seats || [];
    var bar = el('div', 'gplayers');
    for(var sNo = 0; sNo < 2; sNo++){
      var s = seats.filter(function(x){ return x.seat_no === sNo; })[0];
      var p = el('div', 'gplayer gseat' + (r.turn_seat === sNo ? ' turn' : ''));
      p.dataset.seat = sNo;
      var dot = el('div', 'pdot');
      if(kind === 'chess'){
        dot.style.background = sNo === 0 ? '#d6336c' : '#2b2b3a';
      }else{
        dot.classList.add(sNo === 0 ? 'b' : 'w');
      }
      p.appendChild(dot);
      var nmTxt = (s ? s.name : ('座位 ' + (sNo + 1))) + (s && s.mine ? '（我）' : '');
      if(kind === 'chess') nmTxt = (sNo === 0 ? '红 · ' : '黑 · ') + nmTxt;
      p.appendChild(el('div', 'pnm', nmTxt));
      bar.appendChild(p);
    }
    return bar;
  }

  /* ---------------- 五子棋 ---------------- */
  /* 连五判定（与服务端 _gomoku_five 同口径） */
  function gomokuFive(board, idx, mark){
    var dirs = [[1, 0], [0, 1], [1, 1], [1, -1]];
    var x = idx % 15, y = Math.floor(idx / 15), d, s, nx, ny, c;
    for(d = 0; d < 4; d++){
      c = 1;
      for(s = -1; s <= 1; s += 2){
        nx = x + dirs[d][0] * s;
        ny = y + dirs[d][1] * s;
        while(nx >= 0 && nx <= 14 && ny >= 0 && ny <= 14 && Number(board[ny * 15 + nx] || 0) === mark){
          c++; nx += dirs[d][0] * s; ny += dirs[d][1] * s;
        }
      }
      if(c >= 5) return true;
    }
    return false;
  }
  /* 胜判（与服务端 _gomoku_win 同口径）：连五，或下一手成五点 ≥ 2
     （活四 / 跳活四 / 双冲四 / 双活四 / 冲四+活四，对方无法一手同时封堵） */
  function gomokuWin(board, idx, mark){
    if(gomokuFive(board, idx, mark)) return true;
    var x = idx % 15, y = Math.floor(idx / 15), pts = 0;
    var b = board.slice();
    for(var dx = -4; dx <= 4; dx++){
      for(var dy = -4; dy <= 4; dy++){
        var nx = x + dx, ny = y + dy;
        if(nx < 0 || nx > 14 || ny < 0 || ny > 14) continue;
        var k = ny * 15 + nx;
        if(Number(b[k] || 0) !== 0) continue;
        b[k] = mark;
        if(gomokuFive(b, k, mark)){ pts++; if(pts >= 2) return true; }
        b[k] = 0;
      }
    }
    return false;
  }
  /* 结算页高亮：连五时高亮五连珠，必胜形时高亮最后落子 */
  function gomokuWinCells(board, idx, mark){
    var dirs = [[1, 0], [0, 1], [1, 1], [1, -1]];
    var x = idx % 15, y = Math.floor(idx / 15);
    for(var d = 0; d < 4; d++){
      var cells = [idx], s, nx, ny;
      for(s = -1; s <= 1; s += 2){
        nx = x + dirs[d][0] * s;
        ny = y + dirs[d][1] * s;
        while(nx >= 0 && nx <= 14 && ny >= 0 && ny <= 14 && Number(board[ny * 15 + nx] || 0) === mark){
          if(s === -1) cells.unshift(ny * 15 + nx); else cells.push(ny * 15 + nx);
          nx += dirs[d][0] * s; ny += dirs[d][1] * s;
        }
      }
      if(cells.length >= 5) return cells.slice(0, 5);
    }
    return [idx];
  }

  function renderGomoku(box){
    var g = S.game, r = g.room, st = r.state || {}, board = st.board || [];
    var mySeat = r.my_seat;
    var winCells = (r.status === 'done' && r.result && r.result.winner !== null && r.result.winner !== undefined && st.last !== undefined)
      ? gomokuWinCells(board, st.last, r.result.winner + 1) : [];
    box.appendChild(gamePlayersBar('gomoku'));
    var wrap = el('div', 'gobanwrap');
    var ban = el('div', 'goban'); ban.id = 'goban';
    var canPlay = (r.status === 'playing') && (r.turn_seat === mySeat) && !S.gameBusy;
    for(var i = 0; i < 225; i++){
      var c = el('div', 'gocell');
      c.dataset.i = i;
      var v = Number(board[i] || 0);
      if(v) c.appendChild(el('div', 'gstone ' + (v === 1 ? 'b' : 'w')));
      if(winCells.indexOf(i) >= 0) c.classList.add('win');
      if(st.last === i){ c.classList.add('last'); c.appendChild(el('span', 'glast-dot')); }
      if(!v && canPlay){
        (function(idx){
          c.addEventListener('click', function(){ gomokuMove(idx); });
        })(i);
      }
      ban.appendChild(c);
    }
    wrap.appendChild(ban);
    box.appendChild(wrap);
    var mine = r.turn_seat === mySeat;
    var sb = el('div', 'gstatus' + (mine ? ' mine' : ''), mine ? '轮到你落子' : ('等待 ' + gameSeatName(r.turn_seat) + ' 落子…'));
    sb.appendChild(el('span', 'sub', '你执' + (mySeat === 0 ? '黑 ⚫' : '白 ⚪') + ' · 第 ' + ((st.moves || 0) + 1) + ' 手'));
    box.appendChild(sb);
  }

  function gomokuMove(i){
    if(S.gameBusy) return;
    var r = S.game && S.game.room; if(!r) return;
    if(r.turn_seat !== r.my_seat) return;
    if((r.state && r.state.board && r.state.board[i])) return;
    gRun(function(){ return gMove(r.id, r.version, { i: i }).then(refreshGame); });
  }

  /* ---------------- 象棋 ---------------- */
  var CHESS_CHAR = {
    rK: '帅', rA: '仕', rB: '相', rN: '马', rR: '车', rC: '炮', rP: '兵',
    bK: '将', bA: '士', bB: '象', bN: '马', bR: '车', bC: '炮', bP: '卒'
  };

  function chessApply(board, from, to){
    var nb = board.slice();
    nb[to] = nb[from];
    nb[from] = '';
    return nb;
  }

  function chessCan(board, from, to){
    var p = board[from] || '';
    if(!p || from === to) return false;
    if(from < 0 || from > 89 || to < 0 || to > 89) return false;
    var col = p.charAt(0), kind = p.charAt(1), tgt = board[to] || '';
    if(tgt && tgt.charAt(0) === col) return false;
    var fr = Math.floor(from / 9), fc = from % 9, tr = Math.floor(to / 9), tc = to % 9;
    var dr = tr - fr, dc = tc - fc;
    var i, lo, hi, cnt;
    if(kind === 'K'){
      if(Math.abs(dr) + Math.abs(dc) !== 1) return false;
      if(col === 'r') return tr >= 7 && tr <= 9 && tc >= 3 && tc <= 5;
      return tr >= 0 && tr <= 2 && tc >= 3 && tc <= 5;
    }
    if(kind === 'A'){
      if(Math.abs(dr) !== 1 || Math.abs(dc) !== 1) return false;
      if(col === 'r') return tr >= 7 && tr <= 9 && tc >= 3 && tc <= 5;
      return tr >= 0 && tr <= 2 && tc >= 3 && tc <= 5;
    }
    if(kind === 'B'){
      if(Math.abs(dr) !== 2 || Math.abs(dc) !== 2) return false;
      if((board[(fr + dr / 2) * 9 + (fc + dc / 2)] || '')) return false;
      if(col === 'r') return tr >= 5;
      return tr <= 4;
    }
    if(kind === 'N'){
      var leg;
      if(Math.abs(dr) === 2 && Math.abs(dc) === 1) leg = (fr + dr / 2) * 9 + fc;
      else if(Math.abs(dr) === 1 && Math.abs(dc) === 2) leg = fr * 9 + (fc + dc / 2);
      else return false;
      return !(board[leg] || '');
    }
    if(kind === 'R'){
      if(dr !== 0 && dc !== 0) return false;
      if(dr === 0){
        lo = Math.min(fc, tc) + 1; hi = Math.max(fc, tc) - 1;
        for(i = lo; i <= hi; i++) if((board[fr * 9 + i] || '')) return false;
      }else{
        lo = Math.min(fr, tr) + 1; hi = Math.max(fr, tr) - 1;
        for(i = lo; i <= hi; i++) if((board[i * 9 + fc] || '')) return false;
      }
      return true;
    }
    if(kind === 'C'){
      if(dr !== 0 && dc !== 0) return false;
      cnt = 0;
      if(dr === 0){
        lo = Math.min(fc, tc) + 1; hi = Math.max(fc, tc) - 1;
        for(i = lo; i <= hi; i++) if((board[fr * 9 + i] || '')) cnt++;
      }else{
        lo = Math.min(fr, tr) + 1; hi = Math.max(fr, tr) - 1;
        for(i = lo; i <= hi; i++) if((board[i * 9 + fc] || '')) cnt++;
      }
      return tgt ? cnt === 1 : cnt === 0;
    }
    if(kind === 'P'){
      if(col === 'r'){
        if(dr === -1 && dc === 0) return true;
        if(fr <= 4 && dr === 0 && Math.abs(dc) === 1) return true;
        return false;
      }
      if(dr === 1 && dc === 0) return true;
      if(fr >= 5 && dr === 0 && Math.abs(dc) === 1) return true;
      return false;
    }
    return false;
  }

  function chessKing(board, col){
    for(var i = 0; i < 90; i++) if(board[i] === col + 'K') return i;
    return -1;
  }

  function chessAttacked(board, sq, bySeat){
    var want = bySeat === 0 ? 'r' : 'b';
    for(var f = 0; f < 90; f++){
      var p = board[f] || '';
      if(!p || p.charAt(0) !== want) continue;
      /* 将帅照面（飞将）：同列且中间无子也算将军 */
      if(p.charAt(1) === 'K' && (f % 9) === (sq % 9)){
        var fr0 = Math.floor(Math.min(f, sq) / 9), fr1 = Math.floor(Math.max(f, sq) / 9), clear = true;
        for(var r = fr0 + 1; r < fr1; r++){ if(board[r * 9 + (f % 9)]){ clear = false; break; } }
        if(clear) return true;
      }
      if(chessCan(board, f, sq)) return true;
    }
    return false;
  }

  function chessInCheck(board, seat){
    var col = seat === 0 ? 'r' : 'b';
    var kp = chessKing(board, col);
    if(kp < 0) return false;
    return chessAttacked(board, kp, 1 - seat);
  }

  function chessMoves(board, from, seat){
    var out = [];
    var col = seat === 0 ? 'r' : 'b';
    var p = board[from] || '';
    if(!p || p.charAt(0) !== col) return out;
    for(var t = 0; t < 90; t++){
      if(t === from || !chessCan(board, from, t)) continue;
      var b2 = chessApply(board, from, t);
      var kp = chessKing(b2, col);
      if(kp >= 0 && !chessAttacked(b2, kp, 1 - seat)) out.push(t);
    }
    return out;
  }

  function chessHasMove(board, seat){
    var col = seat === 0 ? 'r' : 'b';
    for(var f = 0; f < 90; f++){
      var p = board[f] || '';
      if(!p || p.charAt(0) !== col) continue;
      for(var t = 0; t < 90; t++){
        if(t === f || !chessCan(board, f, t)) continue;
        var b2 = chessApply(board, f, t);
        var kp = chessKing(b2, col);
        if(kp >= 0 && !chessAttacked(b2, kp, 1 - seat)) return true;
      }
    }
    return false;
  }

  /* 象棋棋盘是 9 竖线 × 10 横线，棋子落在「线交点」而非空格中心。
     x = 5% + c/8 * 90%；y：楚河汉界（第 4~5 行之间）加宽 0.85 个行距，
     总行距单位 9.85；SVG 底线与 .chcell 交点共用同一套坐标，绝对对齐。 */
  function chessX(c){ return 5 + c * 11.25; }
  function chessY(r){ return 4 + ((r + (r >= 5 ? 0.85 : 0)) / 9.85) * 92; }
  function chessBoardSvg(){
    var s = '<svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">';
    s += '<g stroke="#8a5a2b" stroke-width="1.1" vector-effect="non-scaling-stroke" fill="none">';
    for(var r = 0; r < 10; r++){
      s += '<line x1="' + chessX(0) + '" y1="' + chessY(r) + '" x2="' + chessX(8) + '" y2="' + chessY(r) + '"/>';
    }
    for(var c = 0; c < 9; c++){
      if(c === 0 || c === 8){
        s += '<line x1="' + chessX(c) + '" y1="' + chessY(0) + '" x2="' + chessX(c) + '" y2="' + chessY(9) + '"/>';
      }else{
        s += '<line x1="' + chessX(c) + '" y1="' + chessY(0) + '" x2="' + chessX(c) + '" y2="' + chessY(4) + '"/>';
        s += '<line x1="' + chessX(c) + '" y1="' + chessY(5) + '" x2="' + chessX(c) + '" y2="' + chessY(9) + '"/>';
      }
    }
    /* 九宫斜线 */
    s += '<line x1="' + chessX(3) + '" y1="' + chessY(0) + '" x2="' + chessX(5) + '" y2="' + chessY(2) + '"/>';
    s += '<line x1="' + chessX(5) + '" y1="' + chessY(0) + '" x2="' + chessX(3) + '" y2="' + chessY(2) + '"/>';
    s += '<line x1="' + chessX(3) + '" y1="' + chessY(7) + '" x2="' + chessX(5) + '" y2="' + chessY(9) + '"/>';
    s += '<line x1="' + chessX(5) + '" y1="' + chessY(7) + '" x2="' + chessX(3) + '" y2="' + chessY(9) + '"/>';
    /* 炮位 / 兵卒位星位十字 */
    var stars = [[2,1],[2,7],[7,1],[7,7],[3,0],[3,2],[3,4],[3,6],[3,8],[6,0],[6,2],[6,4],[6,6],[6,8]];
    stars.forEach(function(p){
      var x = chessX(p[1]), y = chessY(p[0]), o = 2.2, l = 1.3;
      if(p[1] > 0){
        s += '<line x1="' + (x-o-l) + '" y1="' + (y-o) + '" x2="' + (x-o) + '" y2="' + (y-o) + '"/>';
        s += '<line x1="' + (x-o-l) + '" y1="' + (y+o) + '" x2="' + (x-o) + '" y2="' + (y+o) + '"/>';
      }
      if(p[1] < 8){
        s += '<line x1="' + (x+o) + '" y1="' + (y-o) + '" x2="' + (x+o+l) + '" y2="' + (y-o) + '"/>';
        s += '<line x1="' + (x+o) + '" y1="' + (y+o) + '" x2="' + (x+o+l) + '" y2="' + (y+o) + '"/>';
      }
      s += '<line x1="' + (x-o) + '" y1="' + (y-o-l) + '" x2="' + (x-o) + '" y2="' + (y-o) + '"/>';
      s += '<line x1="' + (x+o) + '" y1="' + (y-o-l) + '" x2="' + (x+o) + '" y2="' + (y-o) + '"/>';
      s += '<line x1="' + (x-o) + '" y1="' + (y+o) + '" x2="' + (x-o) + '" y2="' + (y+o+l) + '"/>';
      s += '<line x1="' + (x+o) + '" y1="' + (y+o) + '" x2="' + (x+o) + '" y2="' + (y+o+l) + '"/>';
    });
    s += '</g></svg>';
    return s;
  }

  function renderChess(box){
    var g = S.game, r = g.room, st = r.state || {}, board = st.board || [];
    var mySeat = r.my_seat;
    box.appendChild(gamePlayersBar('chess'));
    var sel = (S.gameSel && typeof S.gameSel.from === 'number') ? S.gameSel.from : -1;
    var moves = (sel >= 0 && r.turn_seat === mySeat) ? chessMoves(board, sel, mySeat) : [];
    var flip = (mySeat === 1);
    var wrap = el('div', 'chwrap');
    var bd = el('div', 'chboard'); bd.id = 'chboard';
    var svg = el('div', 'chsvg'); svg.innerHTML = chessBoardSvg();
    bd.appendChild(svg);
    var midY = (chessY(4) + chessY(5)) / 2;
    var rivL = el('div', 'chriver', '楚 河');
    rivL.style.left = '28%'; rivL.style.top = midY + '%';
    var rivR = el('div', 'chriver', '汉 界');
    rivR.style.left = '72%'; rivR.style.top = midY + '%';
    bd.appendChild(rivL); bd.appendChild(rivR);
    for(var rr = 0; rr < 10; rr++){
      for(var cc = 0; cc < 9; cc++){
        var row = flip ? 9 - rr : rr;
        var col = flip ? 8 - cc : cc;
        var idx = row * 9 + col;
        var cell = el('div', 'chcell');
        cell.dataset.i = idx;
        cell.style.left = chessX(cc) + '%';
        cell.style.top = chessY(rr) + '%';
        if(st.last && (st.last[0] === idx || st.last[1] === idx)) cell.classList.add('last');
        if(idx === sel) cell.classList.add('sel');
        if(moves.indexOf(idx) >= 0) cell.classList.add(board[idx] ? 'cap' : 'mv');
        var piece = board[idx];
        if(piece) cell.appendChild(el('div', 'chpiece ' + piece.charAt(0), CHESS_CHAR[piece] || '?'));
        (function(i2){
          cell.addEventListener('click', function(){ chessTap(i2); });
        })(idx);
        bd.appendChild(cell);
      }
    }
    wrap.appendChild(bd);
    box.appendChild(wrap);

    var isTurn = r.turn_seat === mySeat;
    var txt = isTurn ? (st.check ? '将军！轮到你走' : '轮到你走棋') : ('等待 ' + gameSeatName(r.turn_seat) + ' 走棋…');
    var sb = el('div', 'gstatus' + (isTurn ? ' mine' : ''), txt);
    sb.appendChild(el('span', 'sub', '你执' + (mySeat === 0 ? '红' : '黑') + ' · 点自己的棋子看可走位置'));
    box.appendChild(sb);

    var hist = st.hist || [];
    var undoUsed = st.undoUsed || [false, false];
    var canUndo = isTurn && hist.length >= 2 && !undoUsed[mySeat] && !S.gameBusy;
    var acts = el('div', 'gacts');
    var ub = el('button', 'gbtn yellow' + (canUndo ? '' : ' off'), '悔棋（' + (undoUsed[mySeat] ? '已用' : '每局 1 次') + '）');
    ub.type = 'button';
    if(canUndo) ub.addEventListener('click', function(){ chessAction({ a: 'undo' }); });
    acts.appendChild(ub);
    box.appendChild(acts);
  }

  function chessTap(i){
    var g = S.game; if(!g) return;
    var r = g.room, st = r.state || {}, board = st.board || [];
    if(S.gameBusy || r.turn_seat !== r.my_seat) return;
    var col = r.my_seat === 0 ? 'r' : 'b';
    var sel = (S.gameSel && typeof S.gameSel.from === 'number') ? S.gameSel.from : -1;
    if(sel >= 0){
      var moves = chessMoves(board, sel, r.my_seat);
      if(moves.indexOf(i) >= 0){
        var from = sel;
        S.gameSel = {};
        gRun(function(){ return gMove(r.id, r.version, { from: from, to: i }).then(refreshGame); });
        return;
      }
    }
    var p = board[i] || '';
    if(p && p.charAt(0) === col){ S.gameSel = { from: i }; renderGameRoom(); return; }
    if(sel >= 0){ S.gameSel = {}; renderGameRoom(); }
  }

  function chessAction(act){
    if(S.gameBusy || !S.game) return;
    var r = S.game.room;
    gRun(function(){ return gAct(r.id, r.version, act).then(refreshGame); });
  }

  /* ---------------- 牌桌右上角菜单 / 大厅刷新 ---------------- */
  function openGameMenu(){
    if(!S.game || !S.game.room) { back(); return; }
    var r = S.game.room;
    var items = [
      { label: '复制房号 ' + r.code, fn: function(){ copyText(r.code); } },
      { label: '返回上一页（牌桌保留，可从大厅回到这桌）', fn: function(){ back(); } }
    ];
    /* 对局中也能解散：否则象棋没下完不想下了，房间一直挂着 */
    if(r.status === 'playing'){
      items.push({ label: '解散房间（结束本局，牌桌与局内聊天一并关闭）', fn: function(){
        askConfirm('解散这桌？', '本局未下完也会直接结束，局内聊天一并清空', '解散', function(){
          gRun(function(){
            return gDissolve(r.id).then(function(){
              S.game = null; stopGamePoll();
              goScreen('gamehall');
              if(typeof renderGameHall === 'function'){ renderGameHall(); loadGameList(); }
            });
          });
        });
      }});
    }
    openSheet(items);
  }

  function initGameModule(){
    bind('#btnGameRefresh', 'click', function(){
      if(S.screen === 'gamehall'){ loadGameList(); toast('已刷新'); }
    });
    bind('#btnGameMenu', 'click', openGameMenu);
  }
  initGameModule();
