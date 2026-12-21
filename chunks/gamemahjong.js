/* 果冻微信 · 懒加载模块：gamemahjong
   由 build_app.py 从 src/ 的 @@CHUNK:gamemahjong 标记抽取，不要手改。 */
/* =====================================================================
   果冻微信 · 推倒胡麻将规则 + 牌桌渲染（P18 / I5）
   牌种 0..33：0-8 万 / 9-17 条 / 18-26 筒 / 27-33 东 南 西 北 中 发 白。
   胡牌判定（平胡/碰碰胡/七对/自摸/杠上开花 统一按「4 面子 + 1 将」或七对）：
     服务端只校验牌在手里且时点正确，牌型由各端客户端用这里同一套函数判定。
   ===================================================================== */
  var MJ_HONOR = ['东', '南', '西', '北', '中', '发', '白'];

  function mjSuit(k){ return k < 9 ? 'w' : (k < 18 ? 't' : (k < 27 ? 'b' : 'z')); }

  function mjLabel(k){
    if(k < 9) return (k + 1) + '万';
    if(k < 18) return (k - 8) + '条';
    if(k < 27) return (k - 17) + '筒';
    var i = k - 27;
    return MJ_HONOR[i] || '?';
  }

  function mjTileEl(k, cls){
    var d = el('div', 'mtile ' + mjSuit(k) + (cls ? ' ' + cls : ''));
    var lb = mjLabel(k);
    d.textContent = lb;
    if(lb.length > 1) d.style.fontSize = '11px';
    return d;
  }

  /* 判断剩下的牌能否全部拆成「刻子 / 顺子」 */
  function mjAllMelds(cnt, start){
    var i = start;
    while(i < 34 && cnt[i] === 0) i++;
    if(i >= 34) return true;
    if(cnt[i] >= 3){
      cnt[i] -= 3;
      if(mjAllMelds(cnt, i)){ cnt[i] += 3; return true; }
      cnt[i] += 3;
    }
    if(i < 27 && (i % 9) <= 6 && cnt[i + 1] > 0 && cnt[i + 2] > 0){
      cnt[i]--; cnt[i + 1]--; cnt[i + 2]--;
      if(mjAllMelds(cnt, i)){ cnt[i]++; cnt[i + 1]++; cnt[i + 2]++; return true; }
      cnt[i]++; cnt[i + 1]++; cnt[i + 2]++;
    }
    return false;
  }

  /* 标准胡牌：14 张（或 11/8/5/2 张带副露）可拆为 1 将 + 若干面子
     七对：14 张且恰好 7 个对子（4 张按两对算，标准七对允许） */
  function mahjongCanHu(tiles){
    if(!tiles || tiles.length % 3 !== 2) return false;
    var cnt = new Array(34).fill(0), i;
    for(i = 0; i < tiles.length; i++){
      var t = tiles[i];
      if(typeof t !== 'number' || t < 0 || t > 33) return false;
      cnt[t]++;
    }
    if(tiles.length === 14){
      var pairs = 0, ok7 = true;
      for(i = 0; i < 34; i++){
        if(cnt[i] % 2 !== 0){ ok7 = false; break; }
        pairs += cnt[i] / 2;
      }
      if(ok7 && pairs === 7) return true;
    }
    for(var p = 0; p < 34; p++){
      if(cnt[p] >= 2){
        cnt[p] -= 2;
        var ok = mjAllMelds(cnt, 0);
        cnt[p] += 2;
        if(ok) return true;
      }
    }
    return false;
  }

  /* 听牌：13 张（或 10/7/4/1 张带副露）时，返回所有能胡的牌种 */
  function mahjongTing(tiles){
    var cnt = new Array(34).fill(0), out = [], i;
    for(i = 0; i < tiles.length; i++) cnt[tiles[i]] = (cnt[tiles[i]] || 0) + 1;
    for(var k = 0; k < 34; k++){
      if(cnt[k] < 4){
        var h = tiles.slice();
        h.push(k);
        if(mahjongCanHu(h)) out.push(k);
      }
    }
    return out;
  }

  function mjAct(act){
    if(S.gameBusy || !S.game) return;
    var r = S.game.room;
    gRun(function(){ return gAct(r.id, r.version, act).then(refreshGame); });
  }

  function mjMove(move){
    if(S.gameBusy || !S.game) return;
    var r = S.game.room;
    gRun(function(){ return gMove(r.id, r.version, move).then(refreshGame); });
  }

  function renderMahjong(box){
    var g = S.game, r = g.room, st = r.state || {}, seats = g.seats || [], mySeat = r.my_seat;
    var hand = (g.hand || []).slice().sort(function(a, b){ return a - b; });
    var phase = st.phase || 'discard';
    var melds = st.melds || [[], [], [], []];
    var discards = st.discards || [[], [], [], []];

    /* 轮到我摸牌：自动发一次 draw（服务端随机发牌，客户端不碰牌墙） */
    if(phase === 'draw' && r.turn_seat === mySeat && S.gameAutoDrawV !== r.version && !S.gameBusy){
      S.gameAutoDrawV = r.version;
      setTimeout(function(){
        if(S.game && S.game.room.id === r.id && S.game.room.version === r.version) mjAct({ a: 'draw' });
      }, 60);
    }

    var wrap = el('div', 'mjwrap');
    var opps = el('div', 'mj-opps');
    seats.forEach(function(s){
      if(s.mine) return;
      var o = el('div', 'mj-opp gseat' + (r.turn_seat === s.seat_no ? ' turn' : ''));
      o.dataset.seat = s.seat_no;
      o.appendChild(el('span', 'onm', s.name));
      var tags = [];
      if(st.dealer === s.seat_no) tags.push('庄');
      if(s.seat_no === r.host_seat) tags.push('房主');
      if(tags.length) o.appendChild(el('div', '', tags.join(' · ')));
      if(phase === 'claim' && st.claim_seat === s.seat_no) o.appendChild(el('span', 'role', '操作中'));
      opps.appendChild(o);
    });
    wrap.appendChild(opps);

    var tbl = el('div', 'mj-table');
    var wallTxt = '牌墙剩余 ' + (st.wall !== undefined ? st.wall : 0) + ' 张';
    if(phase === 'claim') wallTxt += ' · 等 ' + gameSeatName(st.claim_seat) + ' 碰 / 杠 / 胡';
    tbl.appendChild(el('div', 'mj-wall', wallTxt));
    if(st.last_discard){
      var dbox = el('div', 'mj-discards');
      dbox.appendChild(el('span', 'mj-wall', gameSeatName(st.last_discard.s) + ' 打出'));
      dbox.appendChild(mjTileEl(st.last_discard.t, 'hot'));
      tbl.appendChild(dbox);
    }
    var myMelds = melds[mySeat] || [];
    if(myMelds.length){
      var mbox = el('div', 'mj-melds');
      mbox.appendChild(el('span', 'mj-wall', '我的副露'));
      myMelds.forEach(function(m){
        mbox.appendChild(mjTileEl(m.k, 'small'));
        if(m.t === 'kong'){
          mbox.appendChild(mjTileEl(m.k, 'small'));
          mbox.appendChild(mjTileEl(m.k, 'small'));
          if(m.concealed) mbox.appendChild(mjTileEl(m.k, 'small'));
        }
        mbox.appendChild(el('span', 'mj-wall', ' '));
      });
      tbl.appendChild(mbox);
    }
    var anyD = false;
    var allD = el('div', 'mj-discards');
    for(var s2 = 0; s2 < 4; s2++){
      var arr = discards[s2] || [];
      if(!arr.length) continue;
      anyD = true;
      arr.slice(-8).forEach(function(t){ allD.appendChild(mjTileEl(t, 'small')); });
      allD.appendChild(el('span', 'mj-wall', ' '));
    }
    if(anyD) tbl.appendChild(allD);
    wrap.appendChild(tbl);

    var myTurnDiscard = (phase === 'discard' && r.turn_seat === mySeat);
    var myClaim = (phase === 'claim' && st.claim_seat === mySeat);
    var stTxt = phase === 'draw'
      ? (r.turn_seat === mySeat ? '正在摸牌…' : ('等待 ' + gameSeatName(r.turn_seat) + ' 摸牌…'))
      : (phase === 'claim'
          ? (myClaim ? '别人打出了牌：可 碰 / 杠 / 胡' : ('等待 ' + gameSeatName(st.claim_seat) + ' 决定…'))
          : (myTurnDiscard ? '轮到你出牌（点一张牌打出）' : ('等待 ' + gameSeatName(r.turn_seat) + ' 出牌…')));
    wrap.appendChild(el('div', 'gstatus' + ((myTurnDiscard || myClaim) ? ' mine' : ''), stTxt));

    var hbox = el('div', 'mj-hand');
    hand.forEach(function(t){
      var e = mjTileEl(t, '');
      if(myTurnDiscard){
        e.addEventListener('click', function(){
          if(S.gameBusy) return;
          mjMove({ tile: t });
        });
      }
      hbox.appendChild(e);
    });
    wrap.appendChild(hbox);
    var mcount = (melds[mySeat] || []).length;
    wrap.appendChild(el('div', 'mj-wall', '我：' + hand.length + ' 张' + (mcount ? ' + ' + mcount + ' 副露' : '')));

    var acts = el('div', 'gacts');
    if(myClaim && st.last_discard){
      var t = st.last_discard.t;
      var cnt = 0;
      hand.forEach(function(x){ if(x === t) cnt++; });
      var canHu = mahjongCanHu(hand.concat([t]));
      var hb = el('button', 'gbtn primary' + (canHu ? '' : ' off'), '胡');
      hb.type = 'button';
      if(canHu) hb.addEventListener('click', function(){ mjAct({ a: 'hu' }); });
      acts.appendChild(hb);
      var canPong = cnt >= 2;
      var pb = el('button', 'gbtn green' + (canPong ? '' : ' off'), '碰');
      pb.type = 'button';
      if(canPong) pb.addEventListener('click', function(){ mjAct({ a: 'pong' }); });
      acts.appendChild(pb);
      var canKong = cnt >= 3;
      var kb = el('button', 'gbtn yellow' + (canKong ? '' : ' off'), '杠');
      kb.type = 'button';
      if(canKong) kb.addEventListener('click', function(){ mjAct({ a: 'kong' }); });
      acts.appendChild(kb);
      var gb = el('button', 'gbtn', '过');
      gb.type = 'button';
      gb.addEventListener('click', function(){ mjAct({ a: 'pass' }); });
      acts.appendChild(gb);
    }else if(myTurnDiscard){
      var canZimo = mahjongCanHu(hand);
      var zb = el('button', 'gbtn primary' + (canZimo ? '' : ' off'),
        st.gang_flag && canZimo ? '杠上开花 · 胡' : '自摸胡');
      zb.type = 'button';
      if(canZimo) zb.addEventListener('click', function(){ mjAct({ a: 'hu' }); });
      acts.appendChild(zb);
      var seen = {};
      hand.forEach(function(x){ seen[x] = (seen[x] || 0) + 1; });
      Object.keys(seen).forEach(function(k){
        if(seen[k] >= 4){
          var ab = el('button', 'gbtn yellow', '暗杠 ' + mjLabel(Number(k)));
          ab.type = 'button';
          ab.addEventListener('click', function(){ mjAct({ a: 'angang', tile: Number(k) }); });
          acts.appendChild(ab);
        }
      });
      if(hand.length % 3 === 1){
        var ting = mahjongTing(hand);
        if(ting.length) wrap.appendChild(el('div', 'mj-wall', '听：' + ting.map(mjLabel).join(' ')));
      }
    }
    if(acts.children.length) wrap.appendChild(acts);
    box.appendChild(wrap);
    if(r.conversation_id && r.scope === 'real') renderGameQuick(box);
  }
