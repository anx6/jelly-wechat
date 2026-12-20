/* 果冻微信 · 懒加载模块：moments
   由 build_app.py 从 src/ 的 @@CHUNK:moments 标记抽取，不要手改。 */
  /* =====================================================================
     朋友圈（P3）
     ---------------------------------------------------------------------
     渲染只做「把 S.moments 变成 DOM」，点赞 / 评论 / 删除的流程在 app.js。
     局部更新走 paintMomentBox()，不整条重建 —— 否则刚点完赞那一下
     图片会全部重新 decode，肉眼可见地闪一下。
     ===================================================================== */

  function renderMomentHead(){
    var me = S.momentAuthor;
    var title = me ? (S.momentSelf ? '我的相册' : (me.nickname || '朋友圈')) : '朋友圈';
    var t = $('#momentTitle'); if(t) t.textContent = title;
    var nick = $('#momentCoverNick');
    if(nick) nick.textContent = me ? (me.nickname || '') : (S.me.nickname || '我的萌将');
    var ava = $('#momentCoverAva');
    if(ava){
      ava.removeAttribute('src');
      ava.setAttribute('data-k', pickKey(me ? me.avatar : S.me.avatar));
    }

    /* 封面：时间线和「我的相册」用的都是**我自己的**封面（那就是我的朋友圈封面），
       只有看别人的相册时拿不到对方的 cover（list_moments 不返回作者的 cover），
       继续用渐变 —— 为此专门再发一次请求不值。 */
    var cover = $('#momentCover');
    if(cover){
      var url = (!me || S.momentSelf) ? (S.momentCover || '') : '';
      if(url){
        cover.classList.add('has-img');
        cover.style.backgroundImage = 'linear-gradient(#0000,#0000), url("' + url + '")';
      }else{
        cover.classList.remove('has-img');
        cover.style.backgroundImage = '';
      }
      cover.classList.toggle('mine', !!S.momentSelf);
    }

    fillImgIn($('#momentCover'));
    /* 发动态是「我」的动作：只有「看别人的相册」才把相机藏起来。
       自己的相册（S.momentSelf）当然要能继续发。 */
    var cam = $('#btnMomentPost');
    if(cam) cam.style.display = (me && !S.momentSelf) ? 'none' : 'block';
    /* 空态文案跟着场景走：别人的相册空了不是「发第一条吧」 */
    var et = $('#momentEmpty .mtitle'), es = $('#momentEmpty .msub');
    if(et) et.textContent = me ? (S.momentSelf ? '相册还是空的' : 'TA 还没发过动态') : '还没有动态';
    if(es) es.textContent = me ? (S.momentSelf ? '点右上角相机，发第一条吧' : '过段时间再来看看') : '点右上角相机，发第一条吧';
  }
  

  /* 赞与互动列表（P3-4）：谁赞了 / 评论了我的哪条动态。
     点一行 → 打开那条动态的详情（openMomentDetail 会自己拉最新数据）。 */
  function renderMFeed(){
    var body = $('#mfeedBody');
    if(!body) return;
    body.innerHTML = '';
    if(S.noMomentFeed){
      body.innerHTML = '<div class="empty" style="display:flex"><div class="eico">🚧</div>' +
        '<div class="etitle">还没开通</div>' +
        '<div class="esub">互动消息要等 p3d 迁移执行后才能用<br>（控制台跑一下 supabase_migration_p3d_moment_feed.sql）</div></div>';
      return;
    }
    var rows = S.momentFeed || [];
    if(!rows.length){
      body.innerHTML = '<div class="empty" style="display:flex"><div class="eico">💬</div>' +
        '<div class="etitle">还没有互动</div>' +
        '<div class="esub">有人赞或评论你的动态时，这里会冒出来</div></div>';
      return;
    }
    rows.forEach(function(r){
      var it = el('div', 'fitem');
      it.setAttribute('role', 'button');
      var ava = el('div', 'fava');
      try{ ava.appendChild(avaImg(r.actor_avatar || 'ava_cat')); }catch(e){ ava.textContent = '🙂'; }
      var mid = el('div', 'fmid');
      var line = el('div', 'fline');
      var nmS = el('span', 'fnm', (r.actor_nick || '果冻用户'));
      /* 三种情况要分开说人话：
         · 赞 → 赞了你的动态
         · 回复（reply_to 是我，且动态不是我发的）→ 回复了你
         · 其余评论（动态是我发的）→ 评论了你的动态 */
      var act = r.item_kind === 'like' ? ' 赞了你的动态'
              : (r.reply_me ? ' 回复了你' : ' 评论了你的动态');
      var actS = el('span', 'fact', act);
      line.appendChild(nmS); line.appendChild(actS);
      mid.appendChild(line);
      if(r.item_kind === 'comment' && r.content){
        /* 回复我的时候 reply_to 就是我自己，再写「回复 我」很奇怪，只留内容 */
        var pre = (r.reply_to_nick && !r.reply_me) ? ('回复 ' + r.reply_to_nick + '：') : '';
        var q = el('div', 'fquote', pre + r.content);
        mid.appendChild(q);
      }
      if(r.moment_excerpt){
        var exc = el('div', 'fexc', r.moment_excerpt);
        mid.appendChild(exc);
      }
      var t = el('div', 'ft', fmtListTime(r.created_at));
      it.appendChild(ava); it.appendChild(mid); it.appendChild(t);
      it.addEventListener('click', function(){
        if(r.moment_id != null) openMomentDetail({ id: r.moment_id });
      });
      body.appendChild(it);
    });
    /* 互动列表的头像走 avaImg() → <img data-k>，靠 fillImgIn 才能拿到 src。
       这里原来漏了这一步，于是每一行左边都是一个 40×40 的空白框
       （后端 list_moment_feed 的 actor_avatar 一直有值，是前端没填）。 */
    fillImgIn(body);
  }

  function momentNode(m){
    var post = el('div', 'post');
    post.dataset.mid = m.id;

    var img = avaImg(m.avatar);
    img.className = 'a';
    /* FR-1120 双击头像快速点赞/取消（300ms 内双击由 dblclick 天然区分单击跳详情） */
    img.addEventListener('dblclick', function(e){
      e.stopPropagation();
      img.classList.remove('pulsing');
      /* 强制重排让动画能连续触发 */
      void img.offsetWidth;
      img.classList.add('pulsing');
      haptic(10);
      doLikeMoment(m, post);
    });
    post.appendChild(img);

    var pbody = el('div', 'pbody');

    var nm = el('div', 'pname', m.nickname);
    nm.addEventListener('click', function(){
      /* 点自己的名字 = 进自己的相册（微信同款），点别人的进对方相册 */
      if(m.mine) return openMyAlbum();
      openMomentsOf(m.author_id, m.nickname, m.avatar);
    });
    pbody.appendChild(nm);

    if(m.content) pbody.appendChild(el('div', 'ptext', m.content));

    /* m.images 兜底：互动列表点进详情时只带 {id}，完整数据靠 getMoment 回填 */
    if((m.images || []).length){
      var g = el('div', momentGridClass(m.images.length));
      (m.images || []).forEach(function(u, i){
        var cell = el('div');
        /* FR-1122 视频动态：images 数组里的 JSON 项 {"url","dur"} 是视频格 */
        var vd = parseMomentVideo(u);
        if(vd && vd.url){
          var v = document.createElement('video');
          v.src = vd.url;
          v.muted = true;
          v.loop = true;
          v.autoplay = true;
          v.playsInline = true;
          v.setAttribute('muted', '');
          v.setAttribute('autoplay', '');
          v.setAttribute('loop', '');
          v.setAttribute('playsinline', '');
          v.className = 'vthumb';
          var badge = el('span', 'vdur', (vd.dur ? fmtMomentDur(vd.dur) + ' ' : '') + '▶');
          cell.appendChild(v);
          cell.appendChild(badge);
          v.addEventListener('click', function(ev){
            ev.stopPropagation();
            openMomentVideo(vd.url);
          });
        }else{
          var im = document.createElement('img');
          im.src = u; im.alt = ''; im.loading = 'lazy';
          im.addEventListener('click', function(){ openViewer(m.images, i); });
          cell.appendChild(im);
        }
        g.appendChild(cell);
      });
      pbody.appendChild(g);
    }

    if(m.location) pbody.appendChild(el('div', 'ploc', '📍 ' + m.location));

    var acts = el('div', 'pacts');
    acts.appendChild(el('span', 'ptime', fmtMomentTime(m.created_at)));

    var like = el('span', 'plike');
    like.setAttribute('role', 'button');
    like.addEventListener('click', function(){ doLikeMoment(m, post); });
    acts.appendChild(like);

    var cm = el('span', 'pcm', '💬 评论');
    cm.setAttribute('role', 'button');
    /* 第四参是滚动锚点：点「评论」以整条动态为准，键盘弹起时把它顶到输入条上方 */
    cm.addEventListener('click', function(){ openCommentBar(m.id, null, null, '', post); });
    acts.appendChild(cm);

    pbody.appendChild(acts);
    post.appendChild(pbody);

    /* 点正文空白进详情（微信同款）。
       用事件委托而不是给每个子元素单独绑：头像/名字/九宫格/操作条/评论区
       都有自己的点击处理，冒泡上来必须排除掉，否则点个图会顺带跳进详情。 */
    pbody.addEventListener('click', function(e){
      var tg = e.target;
      if(tg && tg.closest && tg.closest('.pname,.pgrid,.pacts,.pbox')) return;
      /* 详情页里再点正文不该再进一次详情（否则评论输入条会跟着重开） */
      if(S.screen === 'momentdetail') return;
      openMomentDetail(m);
    });

    paintMomentBox(post, m);

    /* 只有自己的动态才有长按菜单（删除）；别人的不绑，避免长按什么都没发生还以为卡住 */
    if(m.mine){
      bindLongPress(post, function(){
        openSheet([{ label: '删除这条动态', danger: true, fn: function(){ confirmDeleteMoment(m); } }]);
      });
    }
    return post;
  }

  /* 只重画点赞 / 评论区 + 赞按钮状态 */
  function paintMomentBox(node, m){
    if(!node) return;
    var pbody = node.querySelector('.pbody'); if(!pbody) return;

    var box = pbody.querySelector('.pbox');
    if(box) box.innerHTML = '';

    /* likes/comments 兜底：互动列表点进详情时只带 {id}，完整数据靠 getMoment 回填 */
    var hasLike = (m.likes || []).length > 0;
    var hasCm = (m.comments || []).length > 0;

    if(!hasLike && !hasCm){
      if(box) box.remove();
    }else{
      if(!box){ box = el('div', 'pbox'); pbody.appendChild(box); }

      if(hasLike){
        var lk = el('div', 'lkrow');
        lk.appendChild(el('span', 'who', '❤️'));
        (m.likes || []).forEach(function(l, i){
          lk.appendChild(el('span', 'who', l.nickname));
          if(i < m.likes.length - 1) lk.appendChild(el('span', '', '、'));
        });
        box.appendChild(lk);
      }

      if(hasLike && hasCm) box.appendChild(el('div', 'pdiv'));

      (m.comments || []).forEach(function(c){
        var row = el('div', 'cmrow' + (c.mine ? ' mine' : ''));
        row.appendChild(el('span', 'who', c.nickname));
        /* 二级回复才显示「回复 谁」；一级评论不带，和微信一致 */
        if(c.parent_id && c.reply_nick){
          row.appendChild(el('span', 'rep', ' 回复 '));
          row.appendChild(el('span', 'who', c.reply_nick));
        }
        row.appendChild(el('span', '', '：' + c.content));

        row.addEventListener('click', function(){
          /* 点评论 = 回复他；回复落在同一父级下，保证永远只有两层。
             锚点用这一行：滚到能看见「我回的是哪句话」的位置 */
          openCommentBar(m.id, c.parent_id || c.id, c.user_id, c.nickname, row);
        });
        var canDel = c.mine || m.mine;
        if(canDel){
          bindLongPress(row, function(){
            openSheet([{ label: '删除这条评论', danger: true, fn: function(){ doDeleteComment(m, c); } }]);
          });
        }
        box.appendChild(row);
      });
    }

    var like = node.querySelector('.plike');
    if(like){
      like.textContent = m.liked ? '❤️ 已赞' : '♡ 赞';
      like.classList.toggle('on', m.liked);
    }
  }

  /* rows 只在「追加」时传：不传就是整页重绘。
     早先这里对 S.moments 全量循环却不区分 reset，加载更多会把已经渲染过的
     前 10 条再 append 一遍，DOM 变成 10 + 11 = 21 条（测试抓到的）。 */
  function renderMoments(reset, rows){
    var list = $('#momentList'); if(!list) return;
    var skel = $('#momentSkel'), empty = $('#momentEmpty'), more = $('#momentMore');
    if(skel) skel.style.display = 'none';
    if(reset) list.innerHTML = '';
    (rows || S.moments).forEach(function(m){ list.appendChild(momentNode(m)); });
    if(empty) empty.style.display = S.moments.length ? 'none' : 'block';
    if(more) more.style.display = (S.moments.length && S.momentMore) ? 'block' : 'none';
    fillImgIn(list);
  }

  function momentSkeleton(on){
    var skel = $('#momentSkel'), empty = $('#momentEmpty'), more = $('#momentMore');
    if(skel) skel.style.display = on ? 'block' : 'none';
    if(on){
      if(empty) empty.style.display = 'none';
      if(more) more.style.display = 'none';
    }
  }

  /* 迁移没跑 / 请求失败时的兜底：给一句人话，不要白屏 */
  function momentError(msg){
    var list = $('#momentList');
    momentSkeleton(false);
    if(!list) return;
    list.innerHTML = '';
    var box = el('div', 'mempty');
    box.appendChild(el('div', 'memoji', '🫧'));
    box.appendChild(el('div', 'mtitle', msg || '朋友圈暂时打不开'));
    box.appendChild(el('div', 'msub', '稍后下拉刷新试试'));
    list.appendChild(box);
  }

  /* ---------------- 发布页 ---------------- */
  function renderMpPics(){
    var box = $('#mpPics'); if(!box) return;
    box.innerHTML = '';
    var d = S.mp || {};
    var pics = d.pics || [];
    var vid = d.vid;

    pics.forEach(function(p, i){
      var cell = el('div', 'mpcell filled');
      var im = document.createElement('img');
      im.src = p.url; im.alt = '';
      cell.appendChild(im);
      var del = el('div', 'del', '✕');
      del.addEventListener('click', function(e){
        e.stopPropagation();
        pics.splice(i, 1);
        renderMpPics();
      });
      cell.appendChild(del);
      box.appendChild(cell);
    });

    /* FR-1122 视频格：一条动态最多 1 个视频，占一个格子 */
    if(vid && vid.url){
      var vcell = el('div', 'mpcell filled');
      var v = document.createElement('video');
      v.src = vid.url;
      v.muted = true; v.loop = true; v.autoplay = true; v.playsInline = true;
      v.setAttribute('muted', ''); v.setAttribute('autoplay', '');
      v.setAttribute('loop', ''); v.setAttribute('playsinline', '');
      v.className = 'vthumb';
      vcell.appendChild(v);
      vcell.appendChild(el('span', 'vdur', (vid.dur ? fmtMomentDur(vid.dur) + ' ' : '') + '▶'));
      var vdel = el('div', 'del', '✕');
      vdel.addEventListener('click', function(e){
        e.stopPropagation();
        if(S.mp) S.mp.vid = null;
        renderMpPics();
      });
      vcell.appendChild(vdel);
      box.appendChild(vcell);
    }

    if(pics.length < PIC_MAX && !vid){
      var add = el('div', 'mpcell', '＋');
      add.setAttribute('role', 'button');
      add.addEventListener('click', function(){ var f = $('#mpFile'); if(f) f.click(); });
      box.appendChild(add);
    }
  }

  function renderMpMeta(){
    var d = S.mp || {};
    var c = $('#mpCount'); if(c) c.textContent = String((d.text || '').length);
    var v = $('#mpVisVal');
    if(v) v.textContent = momentVisLabel(d.visibility || 'public', (d.allow || []).length);
    var l = $('#mpLocVal'); if(l) l.textContent = d.location || '不显示';
  }

  /* ---------------- 选择可见联系人 ---------------- */
  function renderMvList(){
    var box = $('#mvList'); if(!box) return;
    box.innerHTML = '';
    var d = S.mp || {};
    var t = $('#mvTitle');
    if(t) t.textContent = (d.visibility === 'deny') ? '不给谁看' : '选择可见的人';

    if(!S.friends.length){
      var e = el('div', 'mempty');
      e.appendChild(el('div', 'memoji', '🫥'));
      e.appendChild(el('div', 'mtitle', '还没有好友'));
      e.appendChild(el('div', 'msub', '先去通讯录加几个朋友'));
      box.appendChild(e);
      return;
    }

    S.friends.forEach(function(f){
      var on = (d.allow || []).indexOf(f.user_id) > -1;
      var row = el('div', 'vrow' + (on ? ' on' : ''));
      row.appendChild(el('div', 'ck', on ? '✓' : ''));
      var ava = el('div', 'ava'); ava.appendChild(avaImg(f.avatar));
      row.appendChild(ava);
      row.appendChild(el('div', 'vm', f.remark || f.nickname || '好友'));
      row.addEventListener('click', function(){
        var arr = d.allow || (d.allow = []);
        var i = arr.indexOf(f.user_id);
        if(i > -1) arr.splice(i, 1); else arr.push(f.user_id);
        renderMvList();
      });
      box.appendChild(row);
    });
    fillImgIn(box);
  }

  /* ---------------- 动态详情（P3-2） ----------------
     复用 momentNode 渲染那一条，只是包一层 .detail：
     正文不再截断、评论区展开。评论输入条还是全局那一个 #mCbar。 */
  function renderMomentDetail(m){
    var box = $('#mdBody'); if(!box) return;
    box.innerHTML = '';
    if(!m){
      var e = el('div', 'mempty');
      e.appendChild(el('div', 'memoji', '🫥'));
      e.appendChild(el('div', 'mtitle', '这条动态看不到了'));
      e.appendChild(el('div', 'msub', '可能被删掉，或者对方改了可见范围'));
      box.appendChild(e);
      return;
    }
    var node = momentNode(m);
    node.classList.add('detail');
    box.appendChild(node);
    fillImgIn(box);
    var b = $('#mdBody'); if(b) b.scrollTop = 0;
  }
  

  bind('#btnMpCancel', 'click', function(){
    var d = S.mp || {};
    /* 写了一半的草稿直接扔掉太狠，给一次确认；空白的就直接退，别啰嗦 */
    var dirty = !!String(d.text || '').trim() || (d.pics || []).length > 0;
    if(dirty){
      openSheet([{
        label: '放弃这次编辑',
        danger: true,
        fn: function(){ S.mp = null; goScreen('moments'); }
      }]);
    }else{
      S.mp = null;
      goScreen('moments');
    }
  });

  bind('#mpText', 'input', function(){
    if(S.mp) S.mp.text = this.value;
    renderMpMeta();
  });

  bind('#mpFile', 'change', function(){
    /* FR-1122：输入框同时收图片和视频，按类型分流（视频一条动态限 1 个） */
    var files = Array.prototype.slice.call(this.files || []);
    var vids = files.filter(function(f){ return /^video\//.test(f.type || ''); });
    var imgs = files.filter(function(f){ return /^image\//.test(f.type || ''); });
    if(vids.length) pickMpVid(vids[0]);
    if(imgs.length) pickMpPics(imgs);
    /* 清空 value，否则第二次选同一张图不会触发 change */
    this.value = '';
  });

  bind('#mpVis', 'click', openVisSheet);

  bind('#mpLoc', 'click', openLocSheet);

  bind('#btnMpSend', 'click', submitMoment);

  bind('#btnMvBack', 'click', function(){ goScreen('momentpost'); });

  bind('#btnMvDone', 'click', function(){ renderMpMeta(); goScreen('momentpost'); });

  bind('#mCSend', 'click', sendComment);
  /* P16：评论条原来只有「发送」，没有放弃的出口 —— 用户点开评论后想取消，
     只能切屏或点返回，而返回会把整个朋友圈一起退掉。补一个 ✕。 */
  bind('#mCClose', 'click', closeCommentBar);

  bind('#mCInp', 'keydown', function(e){
    if(e.key === 'Enter'){ e.preventDefault(); sendComment(); }
  });

  bind('#momentBody', 'scroll', function(){
    if(S.screen !== 'moments') return;
    if(this.scrollTop + this.clientHeight < this.scrollHeight - 140) return;
    if(S.momentBusy || !S.momentMore) return;
    loadMomentList(false);
  });
  

  /* =====================================================================
     朋友圈（P3）
     ---------------------------------------------------------------------
     S.momentAuthor 为 null 时是「我的时间线」，非空时是「某人的相册」。
     两个页面共用同一个 screen，靠 renderMomentHead() 换标题和封面。
     ===================================================================== */
  function openMoments(){
    S.momentAuthor = null;
    S.momentSelf = false;
    goPage('moments', 'discover');
  }

  function openMomentsOf(uid, nickname, avatar){
    if(!uid) return openMoments();
    /* 点自己的头像 = 进自己的相册，不是回时间线：「我」页那个入口走的就是这条 */
    if(uid === S.me.id) return openMyAlbum();
    S.momentAuthor = { id: uid, nickname: nickname || '', avatar: avatar || 'ava_hero' };
    S.momentSelf = false;
    goPage('moments', 'discover');
  }

  /* 我的相册：只显示自己的动态（p_author=自己），自己看不受可见期限制 */
  function openMyAlbum(){
    S.momentAuthor = { id: S.me.id, nickname: S.me.nickname || '我', avatar: S.me.avatar || 'ava_hero' };
    S.momentSelf = true;
    goPage('moments', 'me');
  }

  /* 迁移没跑就别反复打服务器：S.noMoments 一旦置位，直接给人话 */
  function loadMomentList(reset){
    if(S.momentBusy) return Promise.resolve();
    if(S.noMoments){ momentError('朋友圈还没开通'); return Promise.resolve(); }
    if(!reset && !S.momentMore) return Promise.resolve();

    S.momentBusy = true;

    if(reset){
      S.moments = [];
      S.momentMore = true;
      var lst = $('#momentList'); if(lst) lst.innerHTML = '';
      momentSkeleton(true);
    }

    var before = (reset || !S.moments.length) ? null : S.moments[S.moments.length - 1].created_at;
    var author = S.momentAuthor ? S.momentAuthor.id : null;

    return loadMoments(before, author, 10).then(function(rows){
      S.momentBusy = false;
      S.moments = reset ? rows : S.moments.concat(rows);
      S.momentMore = rows.length >= 10;
      renderMoments(reset, rows);
      /* 时间线（不是看别人相册）加载成功 = 「我看到了朋友圈」，
         此时清红点。看别人相册不该清 —— 好友的新动态我还没看。 */
      if(!S.momentAuthor && reset){
        markMomentsRead().then(function(){ renderDiscoverDot(); });
      }
    }).catch(function(e){
      S.momentBusy = false;
      if(reset){
        momentError(S.noMoments ? '朋友圈还没开通' : friendly(e.message));
      }else{
        S.momentMore = false;
        var more = $('#momentMore'); if(more) more.style.display = 'none';
      }
    });
  }

  /* 全 App 只认「一份」动态对象：时间线数组和详情页必须指向同一个引用。
     早先详情页刷新时直接 S.moments[i] = fresh 换了引用，DOM 节点却还绑着旧对象，
     于是节点上点赞写进旧对象、评论重绘却读新对象 —— 表现出来就是
     「先点赞再评论，赞突然变回没点」（用户实测）。 */
  function momentById(id){
    if(id == null) return null;
    for(var i = 0; i < S.moments.length; i++){
      if(S.moments[i] && S.moments[i].id === id) return S.moments[i];
    }
    if(S.momentDetail && S.momentDetail.id === id) return S.momentDetail;
    return null;
  }

  /* 原地合并：保留引用，只覆盖服务端回来的字段。
     likes / comments 是服务端权威快照，整体替换；其余标量直接覆盖。 */
  function mergeMoment(dst, src){
    if(!dst || !src) return dst;
    for(var k in src){
      if(Object.prototype.hasOwnProperty.call(src, k)) dst[k] = src[k];
    }
    return dst;
  }

  /* 同一条动态可能同时存在两个节点：时间线一个、详情页一个（两个 screen 都在 DOM 里）。
     早先只 querySelector 第一个，导致详情页点完赞、列表那边不更新（反之亦然）。 */
  function repaintMoment(m){
    if(!m || m.id == null) return;
    var ns = document.querySelectorAll('.post[data-mid="' + m.id + '"]');
    for(var i = 0; i < ns.length; i++) paintMomentBox(ns[i], m);
  }

  function doLikeMoment(m, node){
    var cur = momentById(m && m.id) || m;
    if(!cur) return;
    toggleMomentLike(cur.id).then(function(r){
      cur.liked = r.liked;
      cur.likeCount = r.like_count;
      var uid = S.me.id;
      cur.likes = cur.likes || [];
      if(r.liked){
        var has = cur.likes.some(function(x){ return x.user_id === uid; });
        if(!has) cur.likes.push({ user_id: uid, nickname: S.me.nickname });
      }else{
        cur.likes = cur.likes.filter(function(x){ return x.user_id !== uid; });
      }
      repaintMoment(cur);
    }).catch(function(e){ toast(friendly(e.message)); });
  }

  function confirmDeleteMoment(m){
    openSheet([{
      label: '确定删除（不可恢复）',
      danger: true,
      fn: function(){
        removeMoment(m.id).then(function(){
          S.moments = S.moments.filter(function(x){ return x.id !== m.id; });
          renderMoments(true);
          toast('删掉了');
        }).catch(function(e){ toast(friendly(e.message)); });
      }
    }]);
  }

  /* ---------------- 评论 ---------------- */
  /* 评论条是覆盖在内容上的（绝对定位贴 .app 底边），键盘弹起只会让滚动区变矮，
     不会自动把「被评论的那条」挪上来 —— 所以打开时手动滚一次。
     iOS 的 --vh 是分几步稳定下来的，单次滚动会在键盘完全升起前算错，故多次校正。 */
  function revealForComment(){
    var a = S.cbarAnchor;
    if(!a || !document.body.contains(a)) return;
    var sc = a.closest ? a.closest('.body') : null;
    if(!sc) return;
    var bar = $('#mCbar');
    var barH = (bar && bar.classList.contains('on')) ? bar.offsetHeight : 0;
    var sb = sc.getBoundingClientRect();
    if(!sb.height) return;
    var ab = a.getBoundingClientRect();
    var top = sb.top + 8;
    var bottom = sb.bottom - barH - 14;
    if(ab.bottom <= bottom && ab.top >= top) return;
    if(ab.height > (bottom - top)){
      /* 动态比可视区还高：优先保住顶部，人得先读到正文开头 */
      sc.scrollTop += (ab.top - top);
    }else if(ab.bottom > bottom){
      sc.scrollTop += (ab.bottom - bottom);
    }else if(ab.top < top){
      sc.scrollTop -= (top - ab.top);
    }
  }

  function openCommentBar(mid, parentId, replyTo, replyNick, anchor){
    S.mComment = { mid: mid, parentId: parentId || null, replyTo: replyTo || null, replyNick: replyNick || '' };
    /* 被评论的那条动态/评论行：滚动的锚点 */
    S.cbarAnchor = anchor || document.querySelector('.post[data-mid="' + mid + '"]');
    var bar = $('#mCbar'), inp = $('#mCInp');
    if(!bar || !inp) return;
    /* 给滚动区垫一段底部空间，否则最后一条动态永远被输入条压住（内联 padding:0 只能用 JS 改） */
    var sc = S.cbarAnchor && S.cbarAnchor.closest ? S.cbarAnchor.closest('.body') : null;
    if(sc){
      if(sc.__pb === undefined) sc.__pb = sc.style.paddingBottom;
      sc.style.paddingBottom = '84px';
      S.cbarBody = sc;
    }
    inp.value = '';
    inp.placeholder = replyNick ? ('回复 ' + replyNick + '…') : '评论…';
    bar.classList.add('on');
    revealForComment();
    setTimeout(function(){
      try{ inp.focus(); }catch(e){}
      revealForComment();
    }, 60);
    setTimeout(revealForComment, 320);
    setTimeout(revealForComment, 640);
  }

  function closeCommentBar(){
    var bar = $('#mCbar'), inp = $('#mCInp');
    if(bar) bar.classList.remove('on');
    if(inp) inp.blur();
    if(S.cbarBody && S.cbarBody.__pb !== undefined) S.cbarBody.style.paddingBottom = S.cbarBody.__pb;
    S.cbarBody = null;
    S.mComment = null;
    S.cbarAnchor = null;
  }

  function sendComment(){
    var inp = $('#mCInp');
    var t = ((inp && inp.value) || '').trim();
    var c = S.mComment;
    if(!c) return;
    if(!t){ toast('说点什么再评论吧'); return; }

    var btn = $('#mCSend'); if(btn) btn.disabled = true;

    sendMomentComment(c.mid, t, c.parentId, c.replyTo).then(function(newId){
      if(inp) inp.value = '';
      var target = c;
      closeCommentBar();

      /* 本地插一条临时评论（id 用负数标记「还没被服务端确认」），
         避免为了看自己刚发的一句话而整页重拉、图片重新解码闪一下。
         对象一律从 momentById 取：节点闭包里的 m 可能是详情页刷新前的旧引用。 */
      var m = momentById(target.mid);
      if(m){
        m.comments.push({
          id: -Date.now(),
          user_id: S.me.id,
          nickname: S.me.nickname,
          parent_id: target.parentId,
          reply_to: target.replyTo,
          reply_nick: target.replyNick,
          content: t,
          created_at: new Date().toISOString(),
          mine: true
        });
        repaintMoment(m);
      }
      toast('评论成功 ✧');
    }).catch(function(e){
      toast(friendly(e.message));
    }).then(function(){ if(btn) btn.disabled = false; });
  }

  function doDeleteComment(m, c){
    /* id < 0 是本地临时评论，服务端没有这条，直接去掉 */
    if(c.id < 0){
      m.comments = m.comments.filter(function(x){ return x.id !== c.id; });
      repaintMoment(m);
      return;
    }
    removeMomentComment(c.id).then(function(){
      /* 删一级评论时，它下面的回复也跟着消失（后端同步软删了） */
      m.comments = m.comments.filter(function(x){ return x.id !== c.id && x.parent_id !== c.id; });
      repaintMoment(m);
      toast('删掉了');
    }).catch(function(e){ toast(friendly(e.message)); });
  }

  /* ---------------- 发表 ---------------- */
  function openMomentPost(){
    S.mp = { text: '', pics: [], vid: null, visibility: 'public', allow: [], location: '' };
    var t = $('#mpText'); if(t) t.value = '';
    renderMpPics(); renderMpMeta();
    /* 选人要用好友列表；之前没进过通讯录的话这里是空的 */
    if(!S.friends.length){
      loadFriends().then(function(){ if(S.screen === 'momentvis') renderMvList(); }).catch(function(){});
    }
    goPage('momentpost', 'discover');
  }

  function pickMpPics(files){
    var d = S.mp; if(!d) return;
    var all = Array.prototype.slice.call(files || []).filter(function(f){
      return /^image\//.test(f.type || '');
    });
    if(!all.length) return;

    var room = PIC_MAX - d.pics.length;
    if(room <= 0){ toast('最多 9 张图'); return; }
    if(all.length > room) toast('最多 9 张图，多出的已忽略');

    var picked = all.slice(0, room);
    Promise.all(picked.map(function(f){
      return compressPic(f).then(function(b){
        return { blob: b, url: URL.createObjectURL(b) };
      }).catch(function(){
        return { blob: f, url: URL.createObjectURL(f) };
      });
    })).then(function(arr){
      d.pics = d.pics.concat(arr);
      renderMpPics();
    });
  }

  /* FR-1122 视频动态：一条动态最多 1 个视频，≤50MB、≤60s。
     时长用 <video> 元素读元数据探测，读不出来就放行（发布后也能播）。 */
  function pickMpVid(file){
    var d = S.mp; if(!d) return;
    if(!/^video\//.test(file.type || '')){ toast('请选择视频文件'); return; }
    if(file.size > 50 * 1024 * 1024){ toast('视频最大 50MB'); return; }
    var url = URL.createObjectURL(file);
    var probe = document.createElement('video');
    probe.preload = 'metadata';
    probe.src = url;
    var commit = function(dur){
      d.vid = { blob: file, url: url, dur: dur || 0 };
      renderMpPics();
    };
    probe.onloadedmetadata = function(){
      URL.revokeObjectURL(probe.src); /* 探测完立刻还内存，展示用外面那个 url */
      var dur = probe.duration;
      if(dur && dur > 60){ toast('视频最长 60 秒'); return; }
      commit(dur);
    };
    probe.onerror = function(){ URL.revokeObjectURL(probe.src); commit(0); };
    setTimeout(function(){
      /* 元数据 3s 还没回来（部分机型）就不等了，按时长未知放行 */
      if(!d.vid) commit(0);
    }, 3000);
  }

  function openVisSheet(){
    var d = S.mp; if(!d) return;
    var go = function(v){
      d.visibility = v;
      d.allow = [];
      renderMpMeta();
    };
    openSheet([
      { label: '公开（好友可见）', fn: function(){ go('public'); } },
      { label: '私密（仅自己可见）', fn: function(){ go('private'); } },
      { label: '部分可见', fn: function(){ go('allow'); goScreen('momentvis'); renderMvList(); } },
      { label: '不给谁看', fn: function(){ go('deny'); goScreen('momentvis'); renderMvList(); } }
    ]);
  }

  function openLocSheet(){
    var d = S.mp; if(!d) return;
    openSheet([
      { label: '不显示位置', fn: function(){ d.location = ''; renderMpMeta(); } },
      { label: '使用当前位置', fn: function(){ d.location = '当前位置'; renderMpMeta(); } }
    ]);
  }

  function submitMoment(){
    var d = S.mp; if(!d) return;
    var txt = String((($('#mpText') || {}).value) || d.text || '');
    if(!txt.trim() && !d.pics.length && !d.vid){ toast('写点什么或选张图再发吧'); return; }
    if(txt.length > 1500){ toast('最多 1500 字'); return; }

    var btn = $('#btnMpSend');
    if(btn){ btn.textContent = '…'; btn.style.pointerEvents = 'none'; }
    var done = function(){ if(btn){ btn.textContent = '发表'; btn.style.pointerEvents = ''; } };

    /* 图片并发 3 上传：全串行在 9 张时太慢，全并发在弱网下会把上行打满导致超时 */
    var urls = new Array(d.pics.length);
    var next = 0;
    function worker(){
      if(next >= d.pics.length) return Promise.resolve();
      var i = next++;
      return uploadMomentPic(d.pics[i].blob).then(function(u){ urls[i] = u; return worker(); });
    }
    var ws = [];
    for(var k = 0; k < Math.min(3, d.pics.length); k++) ws.push(worker());

    Promise.all(ws).then(function(){
      /* FR-1122 视频：传完以 JSON 项追加进 images 数组（渲染端按类型分流） */
      if(d.vid && d.vid.blob){
        return uploadMedia('moments/' + S.me.id, d.vid.blob, d.vid.blob.type || 'video/mp4', 'mp4')
          .then(function(u){
            urls.push(JSON.stringify({ url: u, dur: d.vid.dur || 0 }));
          });
      }
    }).then(function(){
      return postMoment({
        content: txt,
        images: urls,
        location: d.location || null,
        visibility: d.visibility || 'public',
        allow: d.allow || []
      });
    }).then(function(){
      done();
      S.mp = null;
      S.momentAuthor = null;
      toast('发表成功 ✧');
      goScreen('moments');
      renderMomentHead();
      loadMomentList(true);
    }).catch(function(e){
      done();
      toast(friendly(e.message));
    });
  }


  /* =====================================================================
     朋友圈周边（P3-2）
     ---------------------------------------------------------------------
     详情页 / 我的相册 / 封面 / 可见期 / 红点。全部依赖 p3c 迁移，
     没跑时统一走 S.noMomentExtra 的降级（功能入口还在，点进去给一句人话）。
     ===================================================================== */

  /* ---------------- 红点 ---------------- */
  function refreshMomentDot(){
    if(!S.sess || S.noMoments) return Promise.resolve();
    /* 两个数字一起刷：好友新动态（朋友圈 cell）+ 赞/评论未读（赞与互动 cell） */
    return Promise.all([loadMomentUnread(), loadMomentFeedUnread()])
      .then(function(){ renderDiscoverDot(); })
      .catch(function(){});
  }

  /* ---------------- 赞与互动（P3-4） ---------------- */
  function openMFeed(){
    goPage('mfeed', 'discover');
    if(S.noMomentFeed){ renderMFeed(); return; }
    var body = $('#mfeedBody');
    if(body) body.innerHTML = '<div class="time">加载中…</div>';
    listMomentFeed(50).then(function(rows){
      if(S.screen !== 'mfeed') return;
      renderMFeed();
      /* 列表已在眼前才清位点：拉取失败时角标保留，下次进来还能看到 */
      if(rows.length || S.momentFeedUnread > 0){
        markMomentFeedSeen().then(renderDiscoverDot);
      }
    }).catch(function(){
      if(S.screen === 'mfeed') renderMFeed();
    });
  }

  /* ---------------- 详情 ---------------- */
  function openMomentDetail(m){
    /* 只带 {id} 进来的场景（赞与互动列表）：列表里已经有完整数据就直接用，
       否则会先渲染一个空壳再等 getMoment 回填，白闪一下。 */
    if(m && m.id != null && m.likes === undefined){
      var hit = momentById(m.id);
      if(hit) m = hit;
    }
    S.momentDetail = m || null;
    goPage('momentdetail', backTo || curTab);
    renderMomentDetail(m || null);
    /* 列表里的数据可能是几分钟前的：进来后静默拉一次单条，点赞/评论数保持最新。
       失败不提示 —— 详情已经渲染出来了，刷新只是锦上添花。 */
    if(m && m.id && !S.noMomentExtra && !String(m.id).match(/^-/)){
      getMoment(m.id).then(function(fresh){
        if(!fresh || fresh.id == null) return;
        /* 关键：绝不把新对象塞进数组换引用（见 momentById 的注释）。
           有同 id 的对象就原地合并，然后统一重绘两个节点。 */
        var tgt = momentById(fresh.id);
        if(tgt){
          /* 结构字段（正文/图片/位置/昵称）变了就得整条重建，否则只更新点赞评论区。
             重建用的还是合并后的 tgt —— 引用没换，点赞状态不会丢。 */
          var structural = (tgt.content !== fresh.content)
            || ((tgt.location || '') !== (fresh.location || ''))
            || ((tgt.nickname || '') !== (fresh.nickname || ''))
            || (JSON.stringify(tgt.images || []) !== JSON.stringify(fresh.images || []));
          mergeMoment(tgt, fresh);
          S.momentDetail = tgt;
          if(S.screen === 'momentdetail' && structural) renderMomentDetail(tgt);
          else repaintMoment(tgt);
        }else{
          S.momentDetail = fresh;
          if(S.screen === 'momentdetail') renderMomentDetail(fresh);
        }
      }).catch(function(){});
    }
  }

  /* 从通知点进来：只有 id，没有对象。交给 openMomentDetail 走「先渲染再静默刷新」
     同一套路径，冷启动（S.moments 还是空）也能落到位。 */
  function openMomentById(mid){
    var id = Number(mid);
    if(!id || isNaN(id)) return;
    var hit = momentById(id);
    if(hit){ openMomentDetail(hit); return; }
    openMomentDetail({ id: id });
  }
  
