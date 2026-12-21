/* 果冻微信 · 懒加载模块：gameddz
   由 build_app.py 从 src/ 的 @@CHUNK:gameddz 标记抽取，不要手改。 */
/* =====================================================================
   果冻微信 · 斗地主规则 + 牌桌渲染（P18 / I4）
   牌型枚举与压制逻辑与服务端 PL/pgSQL（game_ddz_combo / _ddz_beats）一致：
   服务端硬校验 + 客户端提前展示可玩性（出牌按钮置灰 / 牌型提示）。
   牌码：花色 S/H/D/C + 点数 3..10/J/Q/K/A/2；小王 BJ、大王 RJ。
   ===================================================================== */
  var DDZ_SUIT_GLYPH = { S: '♠', H: '♥', D: '♦', C: '♣' };
  var DDZ_RANK_VAL = { '3': 3, '4': 4, '5': 5, '6': 6, '7': 7, '8': 8, '9': 9, '10': 10, 'J': 11, 'Q': 12, 'K': 13, 'A': 14, '2': 15 };
  var DDZ_TYPE_NAME = {
    single: '单张', pair: '对子', trio: '三张', trio1: '三带一', trio2: '三带二',
    straight: '顺子', pairseq: '连对', plane: '飞机', plane1: '飞机带单', plane2: '飞机带对',
    four2: '四带二', four22: '四带两对', bomb: '炸弹', rocket: '王炸'
  };

  function ddzRank(card){
    if(card === 'BJ') return 16;
    if(card === 'RJ') return 17;
    if(!card || card.length < 2) return -1;
    if('SHDC'.indexOf(card.charAt(0)) < 0) return -1;
    var v = DDZ_RANK_VAL[card.slice(1)];
    return v || -1;
  }

  function ddzSort(cards){
    return (cards || []).slice().sort(function(a, b){
      var d = ddzRank(b) - ddzRank(a);
      if(d) return d;
      return a < b ? -1 : (a > b ? 1 : 0);
    });
  }

  function ddzCombo(cards){
    if(!cards || !cards.length) return null;
    var n = cards.length, cnt = {}, i, r, x, y;
    for(i = 0; i < n; i++){
      r = ddzRank(cards[i]);
      if(r < 0) return null;
      cnt[r] = (cnt[r] || 0) + 1;
    }
    if(n === 2 && cnt[16] === 1 && cnt[17] === 1) return { t: 'rocket', l: 2, v: 100 };
    var ranks = Object.keys(cnt).map(Number).sort(function(a, b){ return a - b; });
    if(ranks.length === 1){
      var v = ranks[0];
      if(n === 1) return { t: 'single', l: 1, v: v };
      if(n === 2) return { t: 'pair', l: 2, v: v };
      if(n === 3) return { t: 'trio', l: 3, v: v };
      if(n === 4) return { t: 'bomb', l: 4, v: v };
      return null;
    }
    var minr = ranks[0], maxr = ranks[ranks.length - 1], dn = ranks.length;
    var noBig = !cnt[15] && !cnt[16] && !cnt[17];
    if(n >= 5 && dn === n && noBig && maxr <= 14 && maxr - minr === n - 1) return { t: 'straight', l: n, v: maxr };
    if(n >= 6 && n % 2 === 0 && dn >= 3 && maxr <= 14 && noBig && maxr - minr === dn - 1){
      var ok = true;
      for(x = 3; x <= 14; x++){ if(cnt[x] && cnt[x] !== 2) ok = false; }
      if(ok) return { t: 'pairseq', l: n, v: maxr };
    }
    if(n === 4){
      for(x = 3; x <= 17; x++){ if(cnt[x] === 3) return { t: 'trio1', l: 4, v: x }; }
    }
    if(n === 5){
      for(x = 3; x <= 17; x++){
        if(cnt[x] === 3){
          for(y = 3; y <= 17; y++){ if(y !== x && cnt[y] === 2) return { t: 'trio2', l: 5, v: x }; }
        }
      }
    }
    if(n === 6 || n === 8){
      for(x = 3; x <= 17; x++){
        if(cnt[x] === 4){
          if(n === 6) return { t: 'four2', l: 6, v: x };
          var ok2 = true, c2 = 0;
          for(y = 3; y <= 17; y++){
            if(y !== x && cnt[y]){ if(cnt[y] !== 2) ok2 = false; c2++; }
          }
          if(ok2 && c2 === 2) return { t: 'four22', l: 8, v: x };
        }
      }
    }
    for(var s = 3; s <= 14; s++){
      if(cnt[s] >= 3 && (s === 3 || !(cnt[s - 1] >= 3))){
        var e = s;
        while(e + 1 <= 14 && cnt[e + 1] >= 3) e++;
        var runlen = e - s + 1;
        for(var k = runlen; k >= 2; k--){
          var rem = n - 3 * k;
          if(rem === 0) return { t: 'plane', l: n, v: s + k - 1 };
          if(rem === k) return { t: 'plane1', l: n, v: s + k - 1 };
          if(rem === 2 * k){
            var ok3 = true;
            for(x = 3; x <= 17; x++){
              if(x >= s && x < s + k){ if(((cnt[x] || 0) - 3) % 2 !== 0) ok3 = false; }
              else if(((cnt[x] || 0)) % 2 !== 0) ok3 = false;
            }
            if(ok3) return { t: 'plane2', l: n, v: s + k - 1 };
          }
        }
      }
    }
    return null;
  }

  function ddzBeats(cand, prev){
    if(!cand) return false;
    if(!prev) return true;
    if(prev.t === 'rocket') return false;
    if(cand.t === 'rocket') return true;
    if(cand.t === 'bomb'){
      if(prev.t === 'bomb') return cand.v > prev.v;
      return true;
    }
    if(prev.t === 'bomb') return false;
    return cand.t === prev.t && cand.l === prev.l && cand.v > prev.v;
  }

  function ddzTypeName(t){ return DDZ_TYPE_NAME[t] || t; }

  function ddzCardEl(card, small){
    var d = el('div', 'pcard' + (small ? ' sm' : ''));
    if(card === 'BJ'){ d.classList.add('jk'); d.appendChild(el('div', 'rk', '小王')); return d; }
    if(card === 'RJ'){ d.classList.add('jk'); d.appendChild(el('div', 'rk', '大王')); return d; }
    if(card.charAt(0) === 'H' || card.charAt(0) === 'D') d.classList.add('red');
    d.appendChild(el('div', 'rk', card.slice(1)));
    d.appendChild(el('div', 'suit', DDZ_SUIT_GLYPH[card.charAt(0)] || '?'));
    return d;
  }

  function ddzCardRow(cards, small){
    var row = el('div', 'cardrow');
    (cards || []).forEach(function(c){ row.appendChild(ddzCardEl(c, small)); });
    return row;
  }

  function ddzAct(act){
    if(S.gameBusy || !S.game) return;
    var r = S.game.room;
    gRun(function(){ return gAct(r.id, r.version, act).then(refreshGame); });
  }

  function ddzMove(cards){
    if(S.gameBusy || !S.game) return;
    var r = S.game.room;
    S.gameSel = { cards: {} };
    gRun(function(){ return gMove(r.id, r.version, { cards: ddzSort(cards) }).then(refreshGame); });
  }

  function renderDdz(box){
    var g = S.game, r = g.room, st = r.state || {}, seats = g.seats || [], mySeat = r.my_seat;
    var myHand = ddzSort(g.hand || []);
    if(!S.gameSel || typeof S.gameSel.cards !== 'object') S.gameSel = { cards: {} };
    var sel = S.gameSel.cards;
    Object.keys(sel).forEach(function(c){ if(myHand.indexOf(c) < 0) delete sel[c]; });
    var phase = st.phase || 'bid';

    var wrap = el('div', 'ddzwrap');
    var opps = el('div', 'ddz-opps');
    seats.forEach(function(s){
      if(s.mine) return;
      var o = el('div', 'ddz-opp gseat' + (r.turn_seat === s.seat_no ? ' turn' : ''));
      o.dataset.seat = s.seat_no;
      o.appendChild(el('span', 'onm', s.name));
      var hc = (st.hands_count && st.hands_count[s.seat_no] !== undefined) ? st.hands_count[s.seat_no] : '?';
      o.appendChild(el('span', 'cnt', hc + ' 张'));
      if(st.landlord !== null && st.landlord !== undefined){
        o.appendChild(el('span', 'role' + (st.landlord === s.seat_no ? ' ll' : ''), st.landlord === s.seat_no ? '地主' : '农民'));
      }else{
        var bid = st.bids && st.bids[s.seat_no];
        if(bid !== null && bid !== undefined) o.appendChild(el('span', 'role', bid === 0 ? '不叫' : (bid + ' 分')));
      }
      opps.appendChild(o);
    });
    wrap.appendChild(opps);

    if(st.bottom && st.bottom.length){
      var bot = el('div', 'ddz-bottom');
      bot.appendChild(el('span', '', '底牌'));
      bot.appendChild(ddzCardRow(ddzSort(st.bottom), true));
      wrap.appendChild(bot);
    }

    var tbl = el('div', 'ddz-table');
    var lp = (st.last_play && st.last_play.c && st.last_play.c.length) ? st.last_play : null;
    if(lp){
      var lpSeat = seats.filter(function(x){ return x.seat_no === lp.s; })[0];
      tbl.appendChild(el('div', 'who', (lpSeat ? lpSeat.name : '?') + (lpSeat && lpSeat.mine ? '（我）' : '') + ' 出了'));
      tbl.appendChild(ddzCardRow(ddzSort(lp.c), true));
    }else{
      tbl.appendChild(el('div', 'who', phase === 'bid' ? '叫分阶段 · 叫得最高的人当地主' : '新一轮 · 请自由出牌'));
    }
    wrap.appendChild(tbl);

    var isBidTurn = phase === 'bid' && r.turn_seat === mySeat;
    var isPlayTurn = phase === 'play' && r.turn_seat === mySeat;
    var statusTxt = phase === 'bid'
      ? (isBidTurn ? '轮到你叫分' : ('等待 ' + gameSeatName(r.turn_seat) + ' 叫分…'))
      : (isPlayTurn ? '轮到你出牌' : ('等待 ' + gameSeatName(r.turn_seat) + ' 出牌…'));
    wrap.appendChild(el('div', 'gstatus' + ((isBidTurn || isPlayTurn) ? ' mine' : ''), statusTxt));

    var handBox = el('div', 'ddz-hand');
    var row = el('div', 'cardrow');
    myHand.forEach(function(c){
      var elc = ddzCardEl(c, false);
      if(sel[c]) elc.classList.add('sel');
      if(isPlayTurn){
        elc.addEventListener('click', function(){
          if(sel[c]) delete sel[c]; else sel[c] = true;
          renderGameRoom();
        });
      }
      row.appendChild(elc);
    });
    handBox.appendChild(row);
    if(!myHand.length) handBox.appendChild(el('div', 'ddz-hint', '（手牌已出完）'));
    wrap.appendChild(handBox);

    var mineSeat = seats.filter(function(x){ return x.mine; })[0] || { score: 0 };
    var roleTxt = (st.landlord === mySeat) ? ' · 我是地主'
      : ((st.landlord !== null && st.landlord !== undefined) ? ' · 我是农民' : '');
    wrap.appendChild(el('div', 'ddz-hint', '我：' + myHand.length + ' 张 · 分数 ' + (mineSeat.score || 0) + roleTxt));

    var acts = el('div', 'gacts');
    if(phase === 'bid' && isBidTurn){
      var curBid = st.bid || 0;
      var opts = [['不叫', 0, ''], ['1 分', 1, 'green'], ['2 分', 2, 'yellow'], ['3 分', 3, 'primary']];
      opts.forEach(function(a){
        var dis = a[1] > 0 && a[1] <= curBid;
        var b = el('button', 'gbtn ' + a[2] + (dis ? ' off' : ''), a[0]);
        b.type = 'button';
        if(!dis) b.addEventListener('click', function(){ ddzAct({ a: 'bid', n: a[1] }); });
        acts.appendChild(b);
      });
    }else if(phase === 'play' && isPlayTurn){
      var selCards = Object.keys(sel);
      var combo = selCards.length ? ddzCombo(selCards) : null;
      var needBeat = (lp && lp.s !== mySeat) ? lp : null;
      var canPlay = !!(combo && ddzBeats(combo, needBeat));
      var pb = el('button', 'gbtn primary' + (canPlay ? '' : ' off'), '出牌');
      pb.type = 'button';
      if(canPlay) pb.addEventListener('click', function(){ ddzMove(selCards); });
      acts.appendChild(pb);
      var passOk = !!needBeat;
      var sb = el('button', 'gbtn' + (passOk ? '' : ' off'), '不出');
      sb.type = 'button';
      if(passOk) sb.addEventListener('click', function(){ ddzAct({ a: 'pass' }); });
      acts.appendChild(sb);
      var cb = el('button', 'gbtn', '清空');
      cb.type = 'button';
      cb.addEventListener('click', function(){ S.gameSel = { cards: {} }; renderGameRoom(); });
      acts.appendChild(cb);
    }
    if(acts.children.length) wrap.appendChild(acts);

    if(phase === 'play' && isPlayTurn){
      var sel2 = Object.keys(sel);
      if(sel2.length){
        var c2 = ddzCombo(sel2);
        var tip = c2
          ? ('牌型：' + ddzTypeName(c2.t) + ((lp && lp.s !== mySeat && !ddzBeats(c2, lp)) ? ' · 压不过上一手' : ''))
          : '牌型不合法，点「清空」重选';
        wrap.appendChild(el('div', 'ddz-hint', tip));
      }else{
        wrap.appendChild(el('div', 'ddz-hint', '点牌选中，再点「出牌」；要不起就点「不出」'));
      }
    }
    box.appendChild(wrap);
    if(r.conversation_id && r.scope === 'real') renderGameQuick(box);
  }
