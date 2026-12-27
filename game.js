(() => {
  'use strict';

  const socket = io({
    reconnection: true,
    reconnectionAttempts: Infinity,
    reconnectionDelay: 600
  });

  // ─── Persistent Player Identity ────────────────────────────────────────────
  const STORAGE_PID = 'uno_player_id';
  const STORAGE_NAME = 'uno_player_name';
  const STORAGE_ROOM = 'uno_room_code';
  const STORAGE_MUTED = 'uno_sound_muted';

  function getOrCreatePlayerId() {
    let id = localStorage.getItem(STORAGE_PID);
    if (!id) {
      id = (crypto.randomUUID && crypto.randomUUID()) ||
        `p_${Math.random().toString(36).slice(2, 12)}${Date.now().toString(36)}`;
      localStorage.setItem(STORAGE_PID, id);
    }
    return id;
  }

  const state = {
    playerId: getOrCreatePlayerId(),
    room: null,
    pendingWildCardId: null,
    muted: localStorage.getItem(STORAGE_MUTED) === 'true',
    chatOpen: false,
    unreadChat: 0
  };

  // ─── Quick Reactions ───────────────────────────────────────────────────────
  const QUICK_REACTIONS = [
    { label: '🔥 Nice!', emoji: '🔥 Nice!' },
    { label: '😱 +4!', emoji: '😱 +4!' },
    { label: '📣 UNO!', emoji: '📣 UNO!' },
    { label: '😂 Haha', emoji: '😂 Haha' },
    { label: '👏 GG!', emoji: '👏 GG!' },
    { label: '⚡ Hurry!', emoji: '⚡ Hurry!' }
  ];

  // ─── Web Audio API Synthesizer ─────────────────────────────────────────────
  class SoundFX {
    constructor() {
      this.ctx = null;
    }

    ensureContext() {
      if (state.muted) return null;
      if (!this.ctx) {
        const AudioCtx = window.AudioContext || window.webkitAudioContext;
        if (!AudioCtx) return null;
        this.ctx = new AudioCtx();
      }
      if (this.ctx.state === 'suspended') {
        this.ctx.resume().catch(() => {});
      }
      return this.ctx;
    }

    tone(freq, duration, type = 'triangle', gainVal = 0.14, delay = 0) {
      const ctx = this.ensureContext();
      if (!ctx) return;
      const now = ctx.currentTime + delay;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(freq, now);
      gain.gain.setValueAtTime(0.001, now);
      gain.gain.exponentialRampToValueAtTime(gainVal, now + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.001, now + duration);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + duration + 0.02);
    }

    play(event) {
      if (state.muted || !event) return;
      switch (event) {
        case 'play':
          this.tone(440, 0.08, 'triangle', 0.14, 0);
          this.tone(620, 0.1, 'sine', 0.11, 0.04);
          break;
        case 'draw':
          this.tone(300, 0.07, 'sine', 0.1, 0);
          this.tone(390, 0.07, 'sine', 0.08, 0.04);
          break;
        case 'action':
          this.tone(523.25, 0.09, 'triangle', 0.15, 0);
          this.tone(659.25, 0.12, 'triangle', 0.15, 0.06);
          break;
        case 'penalty':
          this.tone(240, 0.14, 'sawtooth', 0.11, 0);
          this.tone(185, 0.2, 'sawtooth', 0.12, 0.1);
          break;
        case 'wild4':
          this.tone(220, 0.12, 'sawtooth', 0.14, 0);
          this.tone(311, 0.12, 'sawtooth', 0.14, 0.09);
          this.tone(196, 0.28, 'square', 0.13, 0.18);
          break;
        case 'uno':
          this.tone(587.33, 0.1, 'square', 0.11, 0);
          this.tone(880, 0.22, 'triangle', 0.16, 0.08);
          break;
        case 'start':
          this.tone(440, 0.09, 'triangle', 0.13, 0);
          this.tone(554.37, 0.09, 'triangle', 0.13, 0.08);
          this.tone(659.25, 0.16, 'triangle', 0.15, 0.16);
          break;
        case 'win':
          [523.25, 659.25, 783.99, 1046.5].forEach((f, idx) => {
            this.tone(f, 0.24, 'triangle', 0.16, idx * 0.09);
          });
          break;
        default:
          break;
      }
    }
  }
  const sfx = new SoundFX();

  // ─── DOM References ────────────────────────────────────────────────────────
  const $ = (id) => document.getElementById(id);

  const views = {
    home: $('homeView'),
    lobby: $('lobbyView'),
    game: $('gameView')
  };

  const els = {
    toastContainer: $('toastContainer'),
    soundToggleFloat: $('soundToggleFloat'),
    hudSoundBtn: $('hudSoundBtn'),

    nicknameInput: $('nicknameInput'),
    botCountSelect: $('botCountSelect'),
    createRoomBtn: $('createRoomBtn'),
    roomCodeInput: $('roomCodeInput'),
    joinRoomBtn: $('joinRoomBtn'),

    lobbyRoomCode: $('lobbyRoomCode'),
    copyCodeBtn: $('copyCodeBtn'),
    copyInviteBtn: $('copyInviteBtn'),
    leaveLobbyBtn: $('leaveLobbyBtn'),
    lobbySeatCount: $('lobbySeatCount'),
    lobbyDeckBadge: $('lobbyDeckBadge'),
    addBotBtn: $('addBotBtn'),
    lobbyPlayerList: $('lobbyPlayerList'),
    readyToggleBtn: $('readyToggleBtn'),
    startGameBtn: $('startGameBtn'),
    lobbyHint: $('lobbyHint'),
    lobbyChatMessages: $('lobbyChatMessages'),
    lobbyChatForm: $('lobbyChatForm'),
    lobbyChatInput: $('lobbyChatInput'),

    hudRoomCode: $('hudRoomCode'),
    hudActiveColor: $('hudActiveColor'),
    lastActionBanner: $('lastActionBanner'),
    hudChatBtn: $('hudChatBtn'),
    chatUnreadBadge: $('chatUnreadBadge'),
    hudLeaveBtn: $('hudLeaveBtn'),

    floatingReactions: $('floatingReactions'),
    tableArena: $('tableArena'),
    seatsTop: $('seatsTop'),
    seatsLeft: $('seatsLeft'),
    seatsRight: $('seatsRight'),
    directionRing: $('directionRing'),
    directionLabel: $('directionLabel'),
    activeColorBadge: $('activeColorBadge'),
    deckModeBadge: $('deckModeBadge'),
    drawDeckBtn: $('drawDeckBtn'),
    drawCountBadge: $('drawCountBadge'),
    drawDeckCaption: $('drawDeckCaption'),
    discardPile: $('discardPile'),

    playerDock: document.querySelector('.player-dock'),
    myTurnText: $('myTurnText'),
    passTurnBtn: $('passTurnBtn'),
    unoBtn: $('unoBtn'),
    myHand: $('myHand'),

    chatDrawer: $('chatDrawer'),
    closeChatBtn: $('closeChatBtn'),
    gameChatMessages: $('gameChatMessages'),
    gameChatForm: $('gameChatForm'),
    gameChatInput: $('gameChatInput'),

    colorModal: $('colorModal'),
    cancelColorBtn: $('cancelColorBtn'),
    winnerModal: $('winnerModal'),
    winnerTitle: $('winnerTitle'),
    winnerSubtitle: $('winnerSubtitle'),
    scoreboardList: $('scoreboardList'),
    playAgainBtn: $('playAgainBtn'),
    winnerLeaveBtn: $('winnerLeaveBtn')
  };

  // ─── Utilities ─────────────────────────────────────────────────────────────
  function showToast(message, type = 'info') {
    const toast = document.createElement('div');
    toast.className = `toast ${type}`;
    toast.textContent = message;
    els.toastContainer.appendChild(toast);
    setTimeout(() => {
      toast.style.opacity = '0';
      toast.style.transform = 'translateY(-8px)';
      toast.style.transition = 'opacity 0.22s, transform 0.22s';
      setTimeout(() => toast.remove(), 230);
    }, 3200);
  }

  function switchView(name) {
    Object.entries(views).forEach(([key, el]) => {
      el.classList.toggle('active', key === name);
    });
    document.body.classList.toggle('in-game', name === 'game');
  }

  function updateSoundUI() {
    const icon = state.muted ? '🔇' : '🔊';
    const label = state.muted ? 'Muted' : 'Sound On';
    els.soundToggleFloat.querySelector('.sound-icon').textContent = icon;
    els.soundToggleFloat.querySelector('.sound-label').textContent = label;
    els.hudSoundBtn.textContent = icon;
  }

  function toggleSound() {
    state.muted = !state.muted;
    localStorage.setItem(STORAGE_MUTED, String(state.muted));
    updateSoundUI();
    if (!state.muted) sfx.play('play');
  }

  function getNickname() {
    const val = els.nicknameInput.value.trim();
    if (val) localStorage.setItem(STORAGE_NAME, val);
    return val;
  }

  function getInviteUrl(code) {
    return `${window.location.origin}/?room=${encodeURIComponent(code)}`;
  }

  async function copyText(text, label) {
    try {
      await navigator.clipboard.writeText(text);
      showToast(`${label} copied!`, 'success');
    } catch {
      showToast(`Copy: ${text}`, 'info');
    }
  }

  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  // ─── Card SVG & Rendering ──────────────────────────────────────────────────
  function cardCornerText(value) {
    switch (value) {
      case 'skip': return '⊘';
      case 'reverse': return '⇄';
      case 'draw2': return '+2';
      case 'wild': return 'W';
      case 'wild4': return '+4';
      default: return value;
    }
  }

  function cardCenterMarkup(card) {
    if (card.value === 'skip') {
      return `<svg class="card-svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.8" stroke-linecap="round">
        <circle cx="12" cy="12" r="9"></circle>
        <line x1="6" y1="18" x2="18" y2="6"></line>
      </svg>`;
    }
    if (card.value === 'reverse') {
      return `<svg class="card-svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round">
        <path d="M17 2l4 4-4 4"></path>
        <path d="M3 11v-1a4 4 0 0 1 4-4h14"></path>
        <path d="M7 22l-4-4 4-4"></path>
        <path d="M21 13v1a4 4 0 0 1-4 4H3"></path>
      </svg>`;
    }
    if (card.value === 'draw2') {
      return `<span>+2</span>`;
    }
    if (card.value === 'wild') {
      return `<span style="font-size:1.15rem;letter-spacing:0.04em;">WILD</span>`;
    }
    if (card.value === 'wild4') {
      return `<span>+4</span>`;
    }
    return `<span>${escapeHtml(card.value)}</span>`;
  }

  function createUnoCardElement(card) {
    const el = document.createElement('div');
    el.className = `uno-card ${card.color}`;
    const corner = escapeHtml(cardCornerText(card.value));

    el.innerHTML = `
      <span class="corner-index tl">${corner}</span>
      <div class="card-oval">
        <div class="card-center-symbol">${cardCenterMarkup(card)}</div>
      </div>
      <span class="corner-index br">${corner}</span>
    `;
    return el;
  }

  function isCardPlayableClient(card, room) {
    if (!room || room.phase !== 'playing') return false;
    if (room.currentPlayerId !== state.playerId) return false;
    if (room.drawnPlayableCardId) {
      return card.id === room.drawnPlayableCardId;
    }
    const top = room.topDiscard;
    if (!top) return false;
    if (card.color === 'wild') return true;
    if (card.color === room.activeColor) return true;
    if (card.value === top.value) return true;
    return false;
  }

  // ─── Renderers ─────────────────────────────────────────────────────────────
  function renderLobby(room) {
    switchView('lobby');
    els.winnerModal.classList.add('hidden');
    els.colorModal.classList.add('hidden');

    const isHost = room.hostId === state.playerId;
    const me = room.players.find((p) => p.id === state.playerId);
    const maxPlayers = room.maxPlayers || 10;
    const isDoubleDeck = room.players.length >= 5;

    els.lobbyRoomCode.textContent = room.code;
    els.lobbySeatCount.textContent = `${room.players.length}/${maxPlayers} Players`;
    els.lobbyDeckBadge.textContent = isDoubleDeck ? 'Double Deck (216 Cards)' : 'Standard (108 Cards)';
    els.lobbyDeckBadge.classList.toggle('double', isDoubleDeck);

    els.addBotBtn.classList.toggle('hidden', !isHost || room.players.length >= maxPlayers);
    els.readyToggleBtn.classList.toggle('hidden', isHost);
    els.startGameBtn.classList.toggle('hidden', !isHost);

    if (me) {
      els.readyToggleBtn.textContent = me.ready ? '✅ Ready!' : '⏳ Click to Ready';
      els.readyToggleBtn.classList.toggle('btn-primary', !me.ready);
      els.readyToggleBtn.classList.toggle('btn-secondary', me.ready);
    }

    const unreadyGuests = room.players.filter((p) => p.id !== room.hostId && !p.ready);
    const canStart = isHost && room.players.length >= 2 && unreadyGuests.length === 0;
    els.startGameBtn.disabled = !canStart;

    if (room.players.length < 2) {
      els.lobbyHint.textContent = 'Need at least 2 players (invite friends or click + Add Bot).';
    } else if (unreadyGuests.length > 0) {
      els.lobbyHint.textContent = `Waiting for ${unreadyGuests.map((p) => p.name).join(', ')} to ready up.`;
    } else if (isHost) {
      els.lobbyHint.textContent = `Everyone is ready! (${room.players.length} players • ${isDoubleDeck ? '216-card double deck' : '108-card deck'})`;
    } else {
      els.lobbyHint.textContent = 'Waiting for the host to start the game...';
    }

    els.lobbyPlayerList.innerHTML = '';
    for (let i = 0; i < maxPlayers; i++) {
      const p = room.players[i];
      const li = document.createElement('li');
      if (!p) {
        li.className = 'seat-item empty';
        li.textContent = `Seat ${i + 1} — Open`;
        els.lobbyPlayerList.appendChild(li);
        continue;
      }

      li.className = 'seat-item';
      const tags = [];
      if (p.id === room.hostId) tags.push('<span class="tag host">Host</span>');
      if (p.isBot) tags.push('<span class="tag bot">Bot</span>');
      if (!p.connected) tags.push('<span class="tag offline">Offline</span>');
      if (p.id !== room.hostId) {
        tags.push(
          p.ready
            ? '<span class="tag ready">Ready</span>'
            : '<span class="tag waiting">Not Ready</span>'
        );
      }

      const removeBtn =
        isHost && p.id !== state.playerId
          ? `<button class="btn btn-chip" data-remove-id="${escapeHtml(p.id)}" type="button">Remove</button>`
          : '';

      li.innerHTML = `
        <div class="seat-left">
          <div class="avatar-circle" style="background:${escapeHtml(p.avatarColor)}">
            ${escapeHtml(p.name.charAt(0).toUpperCase())}
          </div>
          <div class="seat-meta">
            <div class="seat-name">${escapeHtml(p.name)} ${p.id === state.playerId ? '(You)' : ''}</div>
            <div class="seat-tags">${tags.join('')}</div>
          </div>
        </div>
        ${removeBtn}
      `;
      els.lobbyPlayerList.appendChild(li);
    }
  }

  function renderGame(room) {
    switchView('game');
    document.body.className = `in-game theme-${room.activeColor || 'red'}`;

    const isMyTurn = room.phase === 'playing' && room.currentPlayerId === state.playerId;
    const me = room.players.find((p) => p.id === state.playerId);
    const currentPlayer = room.players.find((p) => p.id === room.currentPlayerId);

    // HUD
    els.hudRoomCode.textContent = `ROOM: ${room.code}`;
    els.hudActiveColor.querySelector('.color-name').textContent = (room.activeColor || 'red').toUpperCase();
    els.lastActionBanner.textContent = room.lastAction ? room.lastAction.detail : 'Game in progress';

    // Direction & Active Color Badge
    els.directionRing.classList.toggle('cw', room.direction === 1);
    els.directionRing.classList.toggle('ccw', room.direction === -1);
    els.directionLabel.textContent = room.direction === 1 ? '↻ Clockwise' : '↺ Counter-CW';

    els.activeColorBadge.className = `active-color-badge ${room.activeColor}`;
    els.activeColorBadge.textContent = (room.activeColor || 'red').toUpperCase();
    els.deckModeBadge.textContent = (room.deckMultiplier || 1) >= 2 ? '216-Card Double Deck' : '108-Card Deck';

    // Draw Pile
    els.drawCountBadge.textContent = String(room.drawCount);
    els.drawDeckBtn.disabled = !isMyTurn || Boolean(room.drawnPlayableCardId);
    const hasAnyPlayable = (room.myHand || []).some((c) => isCardPlayableClient(c, room));
    els.drawDeckBtn.classList.toggle('must-draw', isMyTurn && !hasAnyPlayable && !room.drawnPlayableCardId);
    els.drawDeckCaption.textContent = isMyTurn && !room.drawnPlayableCardId ? 'TAP TO DRAW' : 'DRAW';

    // Discard Pile
    els.discardPile.innerHTML = '';
    const discards = room.recentDiscards || (room.topDiscard ? [room.topDiscard] : []);
    discards.forEach((card, idx) => {
      const cardEl = createUnoCardElement(card);
      const isTop = idx === discards.length - 1;
      const tilt = isTop ? (idx % 2 === 0 ? -3 : 3) : ((idx * 11) % 16) - 8;
      cardEl.style.transform = `rotate(${tilt}deg)`;
      if (isTop) cardEl.classList.add('top-discard');
      els.discardPile.appendChild(cardEl);
    });

    // Opponents distributed around Left / Top / Right oval arcs in clockwise order
    els.seatsTop.innerHTML = '';
    els.seatsLeft.innerHTML = '';
    els.seatsRight.innerHTML = '';

    const myIdx = room.players.findIndex((p) => p.id === state.playerId);
    const orderedOpponents = [];
    if (myIdx !== -1) {
      for (let offset = 1; offset < room.players.length; offset++) {
        orderedOpponents.push(room.players[(myIdx + offset) % room.players.length]);
      }
    }

    const oppCount = orderedOpponents.length;
    els.tableArena.classList.toggle('many-players', room.players.length >= 5);
    els.tableArena.classList.toggle('no-sides', oppCount <= 1);

    const sideCount = oppCount <= 1 ? 0 : oppCount <= 5 ? 1 : oppCount <= 8 ? 2 : 3;
    const leftOpps = orderedOpponents.slice(0, sideCount);
    const topOpps = orderedOpponents.slice(sideCount, oppCount - sideCount);
    const rightOpps = orderedOpponents.slice(oppCount - sideCount);

    function createOpponentSeatEl(opp) {
      const seat = document.createElement('div');
      seat.className = 'opponent-seat';
      if (opp.id === room.currentPlayerId && room.phase === 'playing') seat.classList.add('active-turn');
      if (!opp.connected) seat.classList.add('disconnected');

      const visibleMiniCards = Math.min(room.players.length >= 6 ? 5 : 7, opp.handCount);
      const miniCardsHtml = Array.from({ length: visibleMiniCards })
        .map(() => '<span class="mini-fan-card"></span>')
        .join('');

      const statusBits = [];
      if (opp.isBot) statusBits.push('🤖 Bot');
      if (!opp.connected) statusBits.push('Offline');
      if (opp.id === room.currentPlayerId && room.phase === 'playing') statusBits.push('Turn');

      seat.innerHTML = `
        <div class="opp-top">
          <div class="opp-avatar" style="background:${escapeHtml(opp.avatarColor)}">
            ${escapeHtml(opp.name.charAt(0).toUpperCase())}
          </div>
          <div class="opp-info">
            <div class="opp-name">${escapeHtml(opp.name)}</div>
            <div class="opp-sub">${statusBits.join(' • ') || 'Ready'}</div>
          </div>
        </div>
        <div class="opp-cards-row">
          <div class="mini-fan">${miniCardsHtml}</div>
          <span class="opp-count-pill">${opp.handCount} ${opp.handCount === 1 ? 'card' : 'cards'}</span>
        </div>
        ${opp.saidUno && opp.handCount === 1 ? '<span class="uno-shout-badge">UNO!</span>' : ''}
        ${opp.unoVulnerable ? `<button class="catch-uno-btn" data-catch-id="${escapeHtml(opp.id)}" type="button">🚨 Catch UNO (+2)</button>` : ''}
      `;
      return seat;
    }

    leftOpps.forEach((opp) => els.seatsLeft.appendChild(createOpponentSeatEl(opp)));
    topOpps.forEach((opp) => els.seatsTop.appendChild(createOpponentSeatEl(opp)));
    rightOpps.forEach((opp) => els.seatsRight.appendChild(createOpponentSeatEl(opp)));

    // Player Dock
    els.playerDock.classList.toggle('my-turn', isMyTurn);
    if (room.phase === 'finished') {
      els.myTurnText.textContent = 'Round finished!';
    } else if (isMyTurn && room.drawnPlayableCardId) {
      els.myTurnText.textContent = 'You drew a playable card — play it or pass!';
    } else if (isMyTurn) {
      els.myTurnText.textContent = 'YOUR TURN — Play a glowing card or draw!';
    } else if (currentPlayer) {
      els.myTurnText.textContent = `Waiting for ${currentPlayer.name}...`;
    }

    els.passTurnBtn.classList.toggle('hidden', !(isMyTurn && room.drawnPlayableCardId));

    const canCallUno = me && room.phase === 'playing' && me.handCount <= 2 && !me.saidUno;
    els.unoBtn.disabled = !canCallUno;
    els.unoBtn.classList.toggle('urgent', Boolean(canCallUno));
    els.unoBtn.textContent = me && me.saidUno ? 'UNO! ✓' : 'UNO!';

    // Render Hand
    els.myHand.innerHTML = '';
    const hand = room.myHand || [];
    hand.forEach((card) => {
      const playable = isCardPlayableClient(card, room);
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `hand-card-btn ${playable ? 'playable' : 'unplayable'}`;
      btn.dataset.cardId = card.id;
      btn.appendChild(createUnoCardElement(card));
      btn.addEventListener('click', () => handleHandCardClick(card, playable));
      els.myHand.appendChild(btn);
    });

    // Winner Modal
    if (room.phase === 'finished') {
      renderWinnerModal(room);
    } else {
      els.winnerModal.classList.add('hidden');
    }
  }

  function renderWinnerModal(room) {
    const winner = room.players.find((p) => p.id === room.winnerId);
    const isHost = room.hostId === state.playerId;

    els.winnerTitle.textContent = winner ? `🏆 ${winner.name} Wins!` : 'Round Over!';
    els.winnerSubtitle.textContent =
      winner && winner.id === state.playerId
        ? 'Victory! You cleared your entire hand!'
        : 'Points remaining in opponents’ hands:';

    const sorted = [...room.players].sort((a, b) => a.handCount - b.handCount);
    els.scoreboardList.innerHTML = sorted
      .map((p) => {
        const isWin = p.id === room.winnerId;
        return `
          <div class="score-row ${isWin ? 'winner' : ''}">
            <strong>${isWin ? '👑 ' : ''}${escapeHtml(p.name)}</strong>
            <span>${p.handCount} cards (${p.points ?? 0} pts)</span>
          </div>
        `;
      })
      .join('');

    els.playAgainBtn.classList.toggle('hidden', !isHost);
    if (!isHost) {
      els.winnerSubtitle.textContent += ' (Waiting for host to start next round)';
    }
    els.winnerModal.classList.remove('hidden');
  }

  // ─── Actions ───────────────────────────────────────────────────────────────
  function handleHandCardClick(card, playable) {
    if (!playable) {
      if (state.room && state.room.currentPlayerId !== state.playerId) {
        showToast('Wait for your turn!', 'warn');
      } else {
        showToast('That card cannot be played on the current pile.', 'warn');
      }
      return;
    }

    if (card.color === 'wild') {
      state.pendingWildCardId = card.id;
      els.colorModal.classList.remove('hidden');
      return;
    }

    socket.emit('playCard', { cardId: card.id }, (res) => {
      if (res && res.error) showToast(res.error, 'error');
    });
  }

  function appendChatMessage(msg) {
    const containers = [els.lobbyChatMessages, els.gameChatMessages];
    containers.forEach((box) => {
      const div = document.createElement('div');
      div.className = 'chat-msg';
      const content = msg.reaction ? `${msg.reaction} ${msg.text || ''}` : msg.text;
      div.innerHTML = `<span class="chat-author" style="color:${escapeHtml(msg.avatarColor || '#93c5fd')}">${escapeHtml(msg.playerName)}:</span><span>${escapeHtml(content)}</span>`;
      box.appendChild(div);
      box.scrollTop = box.scrollHeight;
    });

    if (state.room && state.room.phase === 'playing' && !state.chatOpen) {
      state.unreadChat++;
      els.chatUnreadBadge.textContent = String(state.unreadChat);
      els.chatUnreadBadge.classList.remove('hidden');
    }

    if (msg.reaction && state.room && state.room.phase === 'playing') {
      spawnFloatingReaction(`${msg.playerName}: ${msg.reaction}`);
    }
  }

  function spawnFloatingReaction(text) {
    const el = document.createElement('div');
    el.className = 'reaction-float';
    el.style.left = `${20 + Math.random() * 60}%`;
    el.textContent = text;
    els.floatingReactions.appendChild(el);
    setTimeout(() => el.remove(), 2650);
  }

  function setupReactionBars() {
    document.querySelectorAll('[data-reaction-bar]').forEach((bar) => {
      bar.innerHTML = '';
      QUICK_REACTIONS.forEach((r) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'reaction-btn';
        btn.textContent = r.label;
        btn.addEventListener('click', () => {
          socket.emit('sendChat', { reaction: r.emoji, message: '' });
        });
        bar.appendChild(btn);
      });
    });
  }

  // ─── Event Listeners ───────────────────────────────────────────────────────
  els.soundToggleFloat.addEventListener('click', toggleSound);
  els.hudSoundBtn.addEventListener('click', toggleSound);

  els.createRoomBtn.addEventListener('click', () => {
    const name = getNickname();
    if (!name) {
      showToast('Please enter a nickname first.', 'warn');
      els.nicknameInput.focus();
      return;
    }
    const fillBots = Number(els.botCountSelect.value) || 0;
    socket.emit('createRoom', { name, playerId: state.playerId, fillBots }, (res) => {
      if (res && res.error) {
        showToast(res.error, 'error');
        return;
      }
      localStorage.setItem(STORAGE_ROOM, res.code);
      window.history.replaceState({}, '', `/?room=${res.code}`);
      showToast(`Room ${res.code} created!`, 'success');
    });
  });

  els.joinRoomBtn.addEventListener('click', () => {
    const name = getNickname();
    const code = els.roomCodeInput.value.trim().toUpperCase();
    if (!name) {
      showToast('Please enter a nickname first.', 'warn');
      els.nicknameInput.focus();
      return;
    }
    if (code.length < 4) {
      showToast('Enter a valid 6-character room code.', 'warn');
      els.roomCodeInput.focus();
      return;
    }
    socket.emit('joinRoom', { code, name, playerId: state.playerId }, (res) => {
      if (res && res.error) {
        showToast(res.error, 'error');
        return;
      }
      localStorage.setItem(STORAGE_ROOM, res.code);
      window.history.replaceState({}, '', `/?room=${res.code}`);
    });
  });

  els.roomCodeInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') els.joinRoomBtn.click();
  });

  els.copyCodeBtn.addEventListener('click', () => {
    if (state.room) copyText(state.room.code, 'Room code');
  });

  els.copyInviteBtn.addEventListener('click', () => {
    if (state.room) copyText(getInviteUrl(state.room.code), 'Invite link');
  });

  els.hudRoomCode.addEventListener('click', () => {
    if (state.room) copyText(getInviteUrl(state.room.code), 'Invite link');
  });

  els.addBotBtn.addEventListener('click', () => {
    socket.emit('addBot', (res) => {
      if (res && res.error) showToast(res.error, 'error');
    });
  });

  els.readyToggleBtn.addEventListener('click', () => {
    socket.emit('toggleReady');
  });

  els.startGameBtn.addEventListener('click', () => {
    socket.emit('startGame', (res) => {
      if (res && res.error) showToast(res.error, 'error');
    });
  });

  els.lobbyPlayerList.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-remove-id]');
    if (!btn) return;
    socket.emit('removePlayer', { targetId: btn.dataset.removeId }, (res) => {
      if (res && res.error) showToast(res.error, 'error');
    });
  });

  function leaveCurrentRoom() {
    socket.emit('leaveRoom');
    localStorage.removeItem(STORAGE_ROOM);
    window.history.replaceState({}, '', '/');
    state.room = null;
    els.lobbyChatMessages.innerHTML = '';
    els.gameChatMessages.innerHTML = '';
    els.winnerModal.classList.add('hidden');
    els.colorModal.classList.add('hidden');
    els.chatDrawer.classList.remove('open');
    state.chatOpen = false;
    document.body.className = 'theme-red';
    switchView('home');
  }

  els.leaveLobbyBtn.addEventListener('click', leaveCurrentRoom);
  els.hudLeaveBtn.addEventListener('click', leaveCurrentRoom);
  els.winnerLeaveBtn.addEventListener('click', leaveCurrentRoom);

  els.drawDeckBtn.addEventListener('click', () => {
    socket.emit('drawCard', (res) => {
      if (res && res.error) showToast(res.error, 'error');
    });
  });

  els.passTurnBtn.addEventListener('click', () => {
    socket.emit('passTurn', (res) => {
      if (res && res.error) showToast(res.error, 'error');
    });
  });

  els.unoBtn.addEventListener('click', () => {
    socket.emit('callUno', (res) => {
      if (res && res.error) showToast(res.error, 'warn');
    });
  });

  els.tableArena.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-catch-id]');
    if (!btn) return;
    socket.emit('catchUno', { targetId: btn.dataset.catchId }, (res) => {
      if (res && res.error) showToast(res.error, 'warn');
    });
  });

  document.querySelectorAll('.color-choice').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (!state.pendingWildCardId) return;
      const cardId = state.pendingWildCardId;
      const chosenColor = btn.dataset.color;
      state.pendingWildCardId = null;
      els.colorModal.classList.add('hidden');
      socket.emit('playCard', { cardId, chosenColor }, (res) => {
        if (res && res.error) showToast(res.error, 'error');
      });
    });
  });

  els.cancelColorBtn.addEventListener('click', () => {
    state.pendingWildCardId = null;
    els.colorModal.classList.add('hidden');
  });

  els.playAgainBtn.addEventListener('click', () => {
    socket.emit('playAgain', (res) => {
      if (res && res.error) showToast(res.error, 'error');
    });
  });

  // Chat Drawer & Forms
  function setChatOpen(open) {
    state.chatOpen = open;
    els.chatDrawer.classList.toggle('open', open);
    els.chatDrawer.setAttribute('aria-hidden', String(!open));
    if (open) {
      state.unreadChat = 0;
      els.chatUnreadBadge.classList.add('hidden');
      els.gameChatInput.focus();
    }
  }

  els.hudChatBtn.addEventListener('click', () => setChatOpen(!state.chatOpen));
  els.closeChatBtn.addEventListener('click', () => setChatOpen(false));

  function bindChatForm(formEl, inputEl) {
    formEl.addEventListener('submit', (e) => {
      e.preventDefault();
      const text = inputEl.value.trim();
      if (!text) return;
      socket.emit('sendChat', { message: text }, (res) => {
        if (res && res.ok) inputEl.value = '';
      });
    });
  }
  bindChatForm(els.lobbyChatForm, els.lobbyChatInput);
  bindChatForm(els.gameChatForm, els.gameChatInput);

  // ─── Socket Listeners ──────────────────────────────────────────────────────
  socket.on('connect', () => {
    const urlParams = new URLSearchParams(window.location.search);
    const urlRoom = urlParams.get('room');
    const savedRoom = localStorage.getItem(STORAGE_ROOM);
    const targetRoom = (urlRoom || savedRoom || '').trim().toUpperCase();

    if (targetRoom && state.playerId) {
      socket.emit('rejoinRoom', { code: targetRoom, playerId: state.playerId }, (res) => {
        if (res && res.error && urlRoom) {
          els.roomCodeInput.value = targetRoom;
        } else if (res && res.error) {
          localStorage.removeItem(STORAGE_ROOM);
        }
      });
    }
  });

  socket.on('roomState', (roomState) => {
    state.room = roomState;
    localStorage.setItem(STORAGE_ROOM, roomState.code);

    if (roomState.soundEvent) {
      sfx.play(roomState.soundEvent);
    }

    if (roomState.phase === 'lobby') {
      renderLobby(roomState);
    } else {
      renderGame(roomState);
    }
  });

  socket.on('chatMessage', (msg) => {
    appendChatMessage(msg);
  });

  socket.on('unoShouted', ({ playerName }) => {
    spawnFloatingReaction(`🔥 ${playerName}: UNO!`);
    showToast(`${playerName} shouted UNO!`, 'warn');
  });

  socket.on('unoCaught', ({ catcherName, targetName }) => {
    spawnFloatingReaction(`🚨 ${catcherName} caught ${targetName} (+2)!`);
    showToast(`${catcherName} caught ${targetName} (+2 cards)!`, 'error');
  });

  socket.on('toast', ({ message, type }) => {
    showToast(message, type || 'info');
  });

  socket.on('kicked', ({ message }) => {
    showToast(message || 'Removed from room.', 'error');
    localStorage.removeItem(STORAGE_ROOM);
    window.history.replaceState({}, '', '/');
    state.room = null;
    switchView('home');
  });

  // ─── Init ──────────────────────────────────────────────────────────────────
  const savedName = localStorage.getItem(STORAGE_NAME);
  if (savedName) els.nicknameInput.value = savedName;

  const urlParams = new URLSearchParams(window.location.search);
  const inviteRoom = urlParams.get('room');
  if (inviteRoom) {
    els.roomCodeInput.value = inviteRoom.trim().toUpperCase().slice(0, 6);
  }

  setupReactionBars();
  updateSoundUI();
})();
