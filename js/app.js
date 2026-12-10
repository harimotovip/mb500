/**
 * MB-500 Master Web Application
 * Handles routing, UI state, rendering, and interactions.
 */

class MB500App {
  constructor() {
    this.questions = [];
    this.topics = [];
    this.activeList = []; // filtered questions for current view
    this.currentIndex = 0;
    this.currentMode = 'practice'; // 'practice' | 'exam' | 'mistakes' | 'starred' | 'stats'
    this.language = window.appStorage.settings.language || 'ja';
    // Default to light theme
    if (!localStorage.getItem('mb500_theme_explicit')) {
      window.appStorage.saveSettings({ theme: 'light' });
      this.theme = 'light';
    } else {
      this.theme = window.appStorage.settings.theme || 'light';
    }
    this.filterTopic = 'all';
    this.filterType = 'all';
    this.searchQuery = '';
    this.showAnswerImmediately = localStorage.getItem('mb500_recite_mode') === 'true';
    this.answeredState = !!this.showAnswerImmediately; // whether current question in practice mode has been revealed/submitted
    this.userHotspotAnswers = {};
  }

  async init() {
    this.applyTheme(this.theme);
    this.setupEventListeners();

    try {
      const [qRes, tRes] = await Promise.all([
        fetch('./data/questions.json?v=7.1.3').then(r => r.json()),
        fetch('./data/topics.json?v=7.1.3').then(r => r.json())
      ]);

      this.questions = qRes;
      this.topics = tRes;

      this.populateTopicFilters();
      this.setMode('practice');
      this.updateGlobalBadges();

      // Register Service Worker with forced update
      if ('serviceWorker' in navigator) {
        navigator.serviceWorker.register('./sw.js?v=6.0.2').then(reg => {
          reg.update();
        }).catch(err => {
          console.log('SW registration error:', err);
        });
        navigator.serviceWorker.addEventListener('controllerchange', () => {
          console.log('New Service Worker activated, refreshing cache...');
        });
      }
    } catch (err) {
      console.error('Data load error:', err);
      document.getElementById('question-container').innerHTML = `
        <div class="empty-state">
          <div class="empty-icon">⚠️</div>
          <h3>题库数据加载失败</h3>
          <p>请确保通过本地服务器访问（如 python3 server.py）。</p>
          <p style="color:var(--text-muted);font-size:0.85rem;">${err.message}</p>
        </div>
      `;
    }
  }

  applyTheme(theme, isExplicit = false) {
    this.theme = theme;
    if (isExplicit) {
      localStorage.setItem('mb500_theme_explicit', 'true');
    }
    document.documentElement.setAttribute('data-theme', theme);
    const themeBtn = document.getElementById('theme-toggle-btn');
    if (themeBtn) {
      themeBtn.innerHTML = theme === 'dark' ? '☀️' : '🌙';
      themeBtn.title = theme === 'dark' ? '切换浅色模式' : '切换深色模式';
    }
    window.appStorage.saveSettings({ theme });
  }

  async forcePurgeCache() {
    if (confirm('是否清除浏览器离线缓存并强制更新至最新版本？')) {
      if ('caches' in window) {
        const keys = await caches.keys();
        await Promise.all(keys.map(k => caches.delete(k)));
      }
      if ('serviceWorker' in navigator) {
        const registrations = await navigator.serviceWorker.getRegistrations();
        for (const reg of registrations) {
          await reg.unregister();
        }
      }
      window.location.reload(true);
    }
  }

  setLanguage(lang) {
    this.language = lang;
    window.appStorage.saveSettings({ language: lang });
    document.querySelectorAll('.lang-btn').forEach(btn => {
      btn.classList.toggle('active', btn.dataset.lang === lang);
    });
    this.renderCurrent();
  }

  setMode(mode) {
    this.currentMode = mode;
    this.answeredState = !!this.showAnswerImmediately;

    // Update nav tabs (both desktop & mobile)
    document.querySelectorAll('.nav-item, .mobile-nav-item').forEach(el => {
      el.classList.toggle('active', el.dataset.mode === mode);
    });

    const filterBar = document.getElementById('practice-filter-bar');
    if (filterBar) {
      filterBar.style.display = (mode === 'practice') ? 'block' : 'none';
    }

    const practiceView = document.getElementById('practice-view');
    const examView = document.getElementById('exam-view');
    const statsView = document.getElementById('stats-view');

    practiceView.style.display = 'none';
    examView.style.display = 'none';
    statsView.style.display = 'none';

    if (mode === 'practice') {
      practiceView.style.display = 'block';
      this.applyFilters();
    } else if (mode === 'mistakes') {
      practiceView.style.display = 'block';
      const mistakeIds = Object.keys(window.appStorage.mistakes).filter(id => !window.appStorage.mistakes[id].mastered);
      this.activeList = this.questions.filter(q => mistakeIds.includes(String(q.id)));
      this.currentIndex = 0;
      this.renderCurrent();
    } else if (mode === 'starred') {
      practiceView.style.display = 'block';
      this.activeList = this.questions.filter(q => window.appStorage.isStarred(q.id));
      this.currentIndex = 0;
      this.renderCurrent();
    } else if (mode === 'round2') {
      practiceView.style.display = 'block';
      this.activeList = this.questions.filter(q => window.appStorage.isRound2(q.id));
      this.currentIndex = 0;
      this.renderCurrent();
    } else if (mode === 'exam') {
      examView.style.display = 'block';
      this.renderExamHome();
    } else if (mode === 'stats') {
      statsView.style.display = 'block';
      this.renderStats();
    }

    this.updateGlobalBadges();
  }

  populateTopicFilters() {
    const sel = document.getElementById('topic-select');
    if (!sel) return;
    sel.innerHTML = '<option value="all">📚 所有章节 (Topic 1 ~ 20)</option>';
    const csGroup = document.createElement('optgroup');
    csGroup.label = '🎯 专项突破合集 (高频 / 案例 / 判断)';
    csGroup.innerHTML = `
      <option value="mix_core">🔥 高频精选常规专题 (49题)</option>
      <option value="cs_all">🏢 全部 Case Study 合集 (46题)</option>
      <option value="cs_munson">🏢 Case Study 1: Munson's Pickles (13题)</option>
      <option value="cs_adatum">🏢 Case Study 2: ADatum Corporation (10题)</option>
      <option value="cs_wideworld">🏢 Case Study 3: Wide World Importers (16题)</option>
      <option value="cs_bestforyou">🏢 Case Study 4: Best For You Organics (7题)</option>
      <option value="yn_all">✅ 判断正误对比专题 (Yes/No · 56题)</option>
      <option value="yn_yes">🎯 判断正误只背 Yes 合集 (13题)</option>
    `;
    sel.appendChild(csGroup);
    const topicGroup = document.createElement('optgroup');
    topicGroup.label = '📖 按章节筛选 (Topic 1 ~ 20)';
    this.topics.forEach(t => {
      topicGroup.innerHTML += `<option value="${t.id}">Topic ${t.id}: ${t.name_ja} (${t.total_questions}题)</option>`;
    });
    sel.appendChild(topicGroup);
  }

  applyFilters() {
    let list = [...this.questions];

    if (this.filterTopic !== 'all') {
      if (this.filterTopic === 'mix_core') {
        list = list.filter(q => q.high_freq_mix).sort((a, b) => a.id - b.id);
      } else if (this.filterTopic === 'yn_yes') {
        list = list
          .filter(q => q.yn_group && q.type === 'single_choice' && q.ai_verdict && q.ai_verdict.correct_answer === 'A')
          .sort((a, b) => a.yn_group.localeCompare(b.yn_group) || (a.id - b.id));
      } else if (this.filterTopic === 'yn_all') {
        list = list
          .filter(q => q.yn_group)
          .sort((a, b) => a.yn_group.localeCompare(b.yn_group) || (a.id - b.id));
      } else if (this.filterTopic === 'cs_all') {
        const order = { munson: 1, adatum: 2, wideworld: 3, bestforyou: 4 };
        list = list
          .filter(q => q.case_study_group)
          .sort((a, b) => (order[a.case_study_group] - order[b.case_study_group]) || (a.id - b.id));
      } else if (this.filterTopic.startsWith('cs_')) {
        const grp = this.filterTopic.slice(3);
        list = list.filter(q => q.case_study_group === grp);
      } else {
        list = list.filter(q => q.topic === parseInt(this.filterTopic));
      }
    }

    if (this.filterType !== 'all') {
      list = list.filter(q => q.type === this.filterType);
    }

    if (this.searchQuery.trim()) {
      const q = this.searchQuery.toLowerCase();
      list = list.filter(item =>
        item.title.toLowerCase().includes(q) ||
        item.question_en.toLowerCase().includes(q) ||
        item.question_ja.includes(q) ||
        (item.ai_verdict && (item.ai_verdict.concept_en.toLowerCase().includes(q) || item.ai_verdict.concept_ja.includes(q)))
      );
    }

    this.activeList = list;
    this.currentIndex = 0;
    this.answeredState = !!this.showAnswerImmediately;
    this.renderCurrent();
  }

  getCurrentQuestion() {
    if (!this.activeList || this.activeList.length === 0) return null;
    return this.activeList[this.currentIndex];
  }

  renderCurrent() {
    const container = document.getElementById('question-container');
    const q = this.getCurrentQuestion();

    if (!q) {
      let emptyMsg = '没有找到符合条件的题目';
      if (this.currentMode === 'mistakes') emptyMsg = '🎉 太棒了！当前没有任何未掌握的错题！';
      if (this.currentMode === 'starred') emptyMsg = '⭐ 暂无收藏题目，在做题时点击星星即可收藏难点题。';
      if (this.currentMode === 'round2') emptyMsg = '📌 暂无二刷重点标记，第二遍刷题时点击右上角 📌 即可加入二刷重点。';

      container.innerHTML = `
        <div class="empty-state">
          <div class="empty-icon">${this.currentMode === 'mistakes' ? '🏆' : '🔍'}</div>
          <h3>${emptyMsg}</h3>
          <button class="btn btn-primary" onclick="window.mbApp.setMode('practice')">返回即时练习</button>
        </div>
      `;
      this.updateProgressControls();
      return;
    }

    window.appInteractions.resetCurrent();
    this.userHotspotAnswers = {};
    const isStarred = window.appStorage.isStarred(q.id);
    const isRound2 = window.appStorage.isRound2(q.id);
    const prevAnswer = window.appStorage.answers[q.id];

    // Determine question text & options based on language
    let questionText = '';
    let noteText = '';
    if (q.case_summary) {
      questionText = this.renderCaseStudyQuestionHtml(q);
      noteText = (this.language === 'en' && q.note_en)
        ? `<div class="question-note">${this.escapeHtml(q.note_en)}</div>`
        : (this.language === 'ja' && q.note_ja)
          ? `<div class="question-note">${this.escapeHtml(q.note_ja)}</div>`
          : (q.note_ja ? `<div class="question-note bilingual-note"><p>${this.escapeHtml(q.note_ja)}</p><p class="en-sub">${this.escapeHtml(q.note_en)}</p></div>` : '');
    } else if (this.language === 'en') {
      questionText = this.escapeHtml(q.question_en);
      noteText = q.note_en ? `<div class="question-note">${this.escapeHtml(q.note_en)}</div>` : '';
    } else if (this.language === 'ja') {
      questionText = this.escapeHtml(q.question_ja || q.question_en);
      noteText = q.note_ja ? `<div class="question-note">${this.escapeHtml(q.note_ja)}</div>` : '';
    } else {
      // Bilingual
      questionText = `
        <div class="bilingual-block">
          <div class="bilingual-ja">${this.escapeHtml(q.question_ja || q.question_en)}</div>
          <div class="bilingual-en">${this.escapeHtml(q.question_en)}</div>
        </div>
      `;
      noteText = q.note_ja ? `<div class="question-note bilingual-note"><p>${this.escapeHtml(q.note_ja)}</p><p class="en-sub">${this.escapeHtml(q.note_en)}</p></div>` : '';
    }

    // Type Badge
    const typeBadges = {
      'single_choice': '<span class="badge badge-blue">单选题</span>',
      'multi_choice': '<span class="badge badge-purple">多选题 (Select Multiple)</span>',
      'hotspot': '<span class="badge badge-amber">Hotspot 下拉/选择</span>',
      'drag_drop': '<span class="badge badge-emerald">Drag & Drop 拖拽/排序</span>',
      'exhibit_choice': '<span class="badge badge-indigo">图表题 Exhibit</span>'
    };

    // Images in question
    let questionImagesHtml = '';
    if (q.question_images && q.question_images.length > 0) {
      const hasExhibitInQuestionImg = (q.answer_images && q.answer_images.length >= 2) ||
        /following\s+(code|table|exhibit|x\+\+|output|xml|json)/i.test(q.question_en || '');
      if (q.type === 'hotspot' && q.hotspot_boxes && q.hotspot_boxes.length > 0 && !hasExhibitInQuestionImg) {
        questionImagesHtml = `
          <div class="original-scan-toggle-wrap">
            <button type="button" class="btn-toggle-scan" onclick="window.mbApp.toggleOriginalScan()">
              🖼️ 切换查看原卷扫描件截图 (选填参考)
            </button>
            <div id="original-scan-box" class="original-scan-box" style="display:none; margin-top: 0.75rem;">
              ${q.question_images.map(img => `
                <div class="image-wrapper" onclick="window.mbApp.openLightbox('./${img}')">
                  <img src="./${img}" alt="Exhibit" loading="lazy" />
                  <div class="zoom-hint">🔍 点击放大图片</div>
                </div>
              `).join('')}
            </div>
          </div>
        `;
      } else {
        questionImagesHtml = `
          <div class="question-images">
            ${q.question_images.map(img => `
              <div class="image-wrapper" onclick="window.mbApp.openLightbox('./${img}')">
                <img src="./${img}" alt="Exhibit" loading="lazy" />
                <div class="zoom-hint">🔍 点击放大图片</div>
              </div>
            `).join('')}
          </div>
        `;
      }
    }

    // Interactive Area (Options / Drag Drop / Hotspot)
    let interactiveHtml = '';
    if (q.type === 'single_choice' || q.type === 'multi_choice' || q.type === 'exhibit_choice') {
      interactiveHtml = this.renderOptionsHtml(q);
    } else if (q.type === 'drag_drop') {
      interactiveHtml = this.renderDragDropHtml(q);
    } else if (q.type === 'hotspot') {
      interactiveHtml = this.renderHotspotHtml(q);
    }

    const quickJumpHtml = (this.currentMode === 'starred' || this.currentMode === 'mistakes' || this.currentMode === 'round2')
      ? this.renderQuickJumpBarHtml()
      : '';

    container.innerHTML = `
      ${quickJumpHtml}
      <div class="question-card" id="qcard-${q.id}">
        <div class="question-header">
          <div class="q-meta">
            <span class="topic-pill">Topic ${q.topic}</span>
            <span class="q-index-pill">#${q.q_num} (ID: ${q.id})</span>
            ${typeBadges[q.type] || ''}
            ${q.ai_verdict && q.ai_verdict.is_dump_wrong ? '<span class="badge badge-red pulse">⚠️ 题库官方答案疑似有误</span>' : ''}
          </div>
          <div class="q-actions">
            <button class="icon-btn ${isStarred ? 'starred' : ''}" onclick="window.mbApp.toggleCurrentStar()" title="收藏此题（一刷难点）">
              ${isStarred ? '★' : '☆'}
            </button>
            <button class="icon-btn ${isRound2 ? 'round2-marked' : ''}" onclick="window.mbApp.toggleCurrentRound2()" title="加入/取消二刷重点">
              ${isRound2 ? '📌' : '📍'}
            </button>
          </div>
        </div>

        <div class="topic-title-sub">${q.topic_name_ja}</div>
        ${noteText}

        <div class="question-body">
          <div class="question-text">${this.formatCodeSnippets(questionText)}</div>
          ${questionImagesHtml}
        </div>

        <div class="interactive-area" id="interactive-container">
          ${interactiveHtml}
        </div>

        <div class="question-footer">
          <div class="footer-left">
            <button class="btn btn-secondary" id="btn-reveal-answer" onclick="window.mbApp.toggleRevealAnswer()">
              ${this.answeredState ? '隐藏答案解析' : '👁️ 查看正解与深度解析'}
            </button>
            <button class="btn btn-primary" id="btn-submit-answer" onclick="window.mbApp.submitPracticeAnswer()">
              ✓ 提交作答
            </button>
          </div>
          <div class="footer-right">
            <button type="button" class="btn btn-sm ${this.showAnswerImmediately ? 'btn-primary' : 'btn-outline-primary'}" onclick="window.mbApp.toggleReciteMode()" title="开启后切题自动显示正解与解析，适合考前速刷">
              ${this.showAnswerImmediately ? '📖 背题: 已开启' : '📖 背题模式'}
            </button>
            ${this.currentMode === 'mistakes' ? `
              <button class="btn btn-outline-success" onclick="window.mbApp.markCurrentMastered()">
                ✓ 标为已掌握
              </button>
            ` : ''}
          </div>
        </div>

        <div class="solution-container" id="solution-container" style="display: ${this.answeredState ? 'block' : 'none'};">
          ${this.renderSolutionHtml(q)}
        </div>
      </div>
    `;

    // Wire drag & drop if applicable
    if (q.type === 'drag_drop') {
      const containerEl = document.getElementById('interactive-container');
      window.appInteractions.setupDragAndDrop(containerEl, q);
    }

    if (this.answeredState) {
      this.applyAnswerHighlights(q);
    }
    this.updateReciteModeUi();
    this.updateProgressControls();
  }

  renderCaseStudyQuestionHtml(q) {
    const cs = q.case_summary || {};
    let summaryHtml = '';
    if (this.language === 'en') {
      summaryHtml = `<div class="cs-summary-text">${this.escapeHtml(cs.en || '')}</div>`;
    } else if (this.language === 'ja') {
      summaryHtml = `<div class="cs-summary-text">${this.escapeHtml(cs.ja || cs.zh || '')}</div>`;
    } else {
      summaryHtml = `
        <div class="cs-summary-text">${this.escapeHtml(cs.zh || '')}</div>
        ${cs.ja ? `<div class="cs-summary-sub">${this.escapeHtml(cs.ja)}</div>` : ''}
      `;
    }

    // Split question_ja at 【設問】
    const jaFull = q.question_ja || '';
    const jaIdx = jaFull.indexOf('【設問】');
    const jaBody = jaIdx >= 0 ? jaFull.slice(0, jaIdx).trim() : jaFull;
    const jaPrompt = jaIdx >= 0 ? jaFull.slice(jaIdx).trim() : '';

    // Split question_en at last 'You need to' or after Issues bullets
    const enFull = q.question_en || '';
    const issuesIdx = enFull.indexOf('Issues -');
    let enSplit = -1;
    if (issuesIdx >= 0) {
      const lines = enFull.slice(issuesIdx).split('\n');
      let seenBullet = false;
      let offset = issuesIdx;
      for (const line of lines) {
        const ls = line.trim();
        if (ls.startsWith('•')) seenBullet = true;
        else if (seenBullet && ls && !ls.startsWith('•')) {
          enSplit = offset;
          break;
        }
        offset += line.length + 1;
      }
    }
    if (enSplit < 0) enSplit = enFull.lastIndexOf('You need to');
    const enBody = enSplit > 0 ? enFull.slice(0, enSplit).trim() : enFull;
    const enPrompt = enSplit > 0 ? enFull.slice(enSplit).trim() : '';

    let promptHtml = '';
    if (this.language === 'en') {
      promptHtml = this.escapeHtml(enPrompt || enFull);
    } else if (this.language === 'ja') {
      promptHtml = this.escapeHtml(jaPrompt || jaFull);
    } else {
      promptHtml = `
        <div class="bilingual-ja">${this.escapeHtml(jaPrompt || jaFull)}</div>
        ${enPrompt ? `<div class="bilingual-en">${this.escapeHtml(enPrompt)}</div>` : ''}
      `;
    }

    let bodyHtml = '';
    if (this.language === 'en') {
      bodyHtml = this.escapeHtml(enBody);
    } else if (this.language === 'ja') {
      bodyHtml = this.escapeHtml(jaBody);
    } else {
      bodyHtml = `
        <div class="bilingual-ja">${this.escapeHtml(jaBody)}</div>
        <div class="bilingual-en">${this.escapeHtml(enBody)}</div>
      `;
    }

    return `
      <div class="cs-summary-box">
        <div class="cs-summary-header">💡 Case Study 本题速读摘要（已为你提炼关键条件，点击最下方可展开完整原文）</div>
        ${summaryHtml}
      </div>
      <div class="cs-prompt-box">${promptHtml}</div>
      <details class="cs-collapse">
        <summary>📖 展开完整 Case Study 背景原文（点击查看 / 收起）</summary>
        <div class="cs-full-body">${bodyHtml}</div>
      </details>
    `;
  }

  renderOptionsHtml(q) {
    const isMulti = (q.type === 'multi_choice');
    return `
      <div class="options-list ${isMulti ? 'multi' : 'single'}">
        ${q.options.map(opt => {
      let text = '';
      if (this.language === 'en') {
        text = this.escapeHtml(opt.text_en);
      } else if (this.language === 'ja') {
        text = this.escapeHtml(opt.text_ja || opt.text_en);
      } else {
        text = `
              <div class="bilingual-opt">
                <div>${this.escapeHtml(opt.text_ja || opt.text_en)}</div>
                <div class="en-sub">${this.escapeHtml(opt.text_en)}</div>
              </div>
            `;
      }

      return `
            <div class="option-card" data-key="${opt.key}" onclick="window.mbApp.handleOptionClick('${opt.key}', ${isMulti})">
              <div class="option-indicator">${opt.key}</div>
              <div class="option-content">${text}</div>
            </div>
          `;
    }).join('')}
      </div>
    `;
  }

  renderDragDropHtml(q) {
    let actions = [];
    if (q.drag_actions && q.drag_actions.length > 0) {
      actions = q.drag_actions;
    } else {
      const expText = q.explanation_en || q.explanation_ja || q.explanation || '';
      const stepMatches = expText.match(/Step\s*\d+\s*:\s*([^\n]+)/gi);
      const fallback = (stepMatches && stepMatches.length > 0)
        ? stepMatches.map(s => s.replace(/Step\s*\d+\s*:\s*/i, '').trim())
        : ['Action A', 'Action B', 'Action C', 'Action D'];
      actions = fallback.map(t => ({ text_en: t, text_ja: t }));
    }

    const slots = (q.drag_slots && q.drag_slots.length > 0)
      ? q.drag_slots
      : actions.map((_, idx) => ({ index: idx + 1, label_en: '', label_ja: '' }));

    const hasLabels = slots.some(s => s.label_en);

    const formatLang = (ja, en) => {
      if (this.language === 'en') return this.escapeHtml(en || ja);
      if (this.language === 'ja') return this.escapeHtml(ja || en);
      if (!ja || ja === en) return this.escapeHtml(en);
      return `<div class="bilingual-opt"><div>${this.escapeHtml(ja)}</div><div class="en-sub">${this.escapeHtml(en)}</div></div>`;
    };

    return `
      <div class="drag-drop-container">
        <div class="drag-instructions">
          💡 <strong>交互提示</strong>: 电脑端可直接拖拽，手机端可<strong>先点击下方操作项，再点击目标槽位</strong>即可自动填入！（共 ${actions.length} 个可选项 ➔ 填入 ${slots.length} 个目标槽位）
        </div>
        <div class="drag-slots-pool">
          <div class="pool-header">${hasLabels ? '🎯 目标匹配槽位 (Answer Area)' : '🎯 目标顺序槽位 (Target Order)'}</div>
          <div class="slots-grid">
            ${slots.map((slot, idx) => {
      const placeholderText = hasLabels
        ? `匹配第 ${idx + 1} 项 (点击或拖拽放入)`
        : `Step ${idx + 1} (点击或拖拽放入)`;
      return `
                <div class="drag-slot-row">
                  ${hasLabels ? `<div class="slot-req-label"><strong>#${idx + 1}:</strong> ${formatLang(slot.label_ja, slot.label_en)}</div>` : ''}
                  <div class="drop-slot" data-slot-index="${idx}" data-placeholder="${this.escapeHtml(placeholderText)}">
                    <span class="slot-placeholder">${this.escapeHtml(placeholderText)}</span>
                  </div>
                  <div class="drag-slot-feedback" id="drag-feedback-${idx}"></div>
                </div>
              `;
    }).join('')}
          </div>
        </div>
        <div class="drag-sources-pool">
          <div class="pool-header">📋 可选操作列表 (Actions Pool · 共 ${actions.length} 项)</div>
          <div class="sources-list">
            ${actions.map((act, idx) => `
              <div class="drag-item" draggable="true" data-id="item_${idx}" data-en="${this.escapeHtml(act.text_en)}">
                ${formatLang(act.text_ja, act.text_en)}
              </div>
            `).join('')}
          </div>
        </div>
      </div>
    `;
  }

  renderHotspotHtml(q) {
    if (!q.hotspot_boxes || q.hotspot_boxes.length === 0) return '';
    return `
      <div class="hotspot-answer-table-card">
        <div class="table-header-bar">
          <div class="table-title">
            <span class="table-icon">📋</span>
            <span>Answer Area (作答区域 - 请在下方各下拉框中选择配置)</span>
          </div>
        </div>
        <div class="table-responsive-wrapper">
          <table class="hotspot-native-table">
            <thead>
              <tr>
                <th class="col-req">Element / Requirement (要件・項目)</th>
                <th class="col-val">Value / Action (選択肢・設定値)</th>
              </tr>
            </thead>
            <tbody>
              ${q.hotspot_boxes.map(box => {
      const currentVal = this.userHotspotAnswers[box.box_id] || '';
      const reqTitleJa = box.title_ja || box.title_en;
      const reqTitleEn = box.title_en;
      return `
                  <tr class="hotspot-row" data-box-id="${box.box_id}">
                    <td class="req-cell">
                      <span class="box-badge">Box ${box.box_id}</span>
                      <div class="req-text-primary">${this.language === 'en' ? this.escapeHtml(reqTitleEn) : this.escapeHtml(reqTitleJa)}</div>
                      ${(this.language !== 'en' && reqTitleEn !== reqTitleJa) ? `<div class="req-text-secondary">${this.escapeHtml(reqTitleEn)}</div>` : ''}
                    </td>
                    <td class="val-cell">
                      <div class="select-wrapper">
                        <select class="native-dropdown ${currentVal ? 'has-value' : ''}" 
                          id="hotspot-select-${box.box_id}" 
                          data-box-id="${box.box_id}" 
                          onchange="window.mbApp.handleHotspotDropdownChange(${box.box_id}, this.value)">
                          <option value="" disabled ${!currentVal ? 'selected' : ''}>-- 请点击下拉选择 (Select option) --</option>
                          ${box.options.map((opt, oIdx) => {
                            const optJa = (box.options_ja && box.options_ja[oIdx]) ? box.options_ja[oIdx] : opt;
                            let dispOpt = opt;
                            if (this.language === 'ja') dispOpt = optJa;
                            else if (this.language !== 'en' && optJa && optJa !== opt) dispOpt = `${optJa} (${opt})`;
                            return `
                            <option value="${this.escapeHtml(opt)}" ${currentVal === opt ? 'selected' : ''}>
                              ${this.escapeHtml(dispOpt)}
                            </option>`;
                          }).join('')}
                        </select>
                        <div class="dropdown-feedback" id="feedback-box-${box.box_id}"></div>
                      </div>
                    </td>
                  </tr>
                `;
    }).join('')}
            </tbody>
          </table>
        </div>
      </div>
    `;
  }

  handleHotspotDropdownChange(boxId, val) {
    if (this.currentMode !== 'exam' && this.answeredState) return;
    this.userHotspotAnswers[boxId] = val;
    if (window.appInteractions) {
      window.appInteractions.setHotspotSelection(boxId, val);
    }
    const selectEl = document.getElementById(`hotspot-select-${boxId}`);
    if (selectEl) {
      selectEl.classList.toggle('has-value', !!val);
    }
    if (this.currentMode === 'exam' && window.appExam && window.appExam.isActive) {
      const selSummary = Object.entries(this.userHotspotAnswers)
        .filter(([, v]) => !!v)
        .map(([k, v]) => `Box ${k}: ${v}`)
        .join(' | ');
      window.appExam.recordAnswer(window.appExam.currentIndex, {
        hotspot: { ...this.userHotspotAnswers },
        selected: selSummary
      });
    }
  }

  toggleOriginalScan() {
    const box = document.getElementById('original-scan-box');
    if (box) {
      const isHidden = (box.style.display === 'none' || !box.style.display);
      box.style.display = isHidden ? 'block' : 'none';
    }
  }

  normalizeDragText(s) {
    return (s || '')
      .toLowerCase()
      .replace(/^[\[|\]]+\s*/, '')
      .replace(/\s*([.\\-])\s*/g, '$1')
      .replace(/\.$/, '')
      .replace(/\s+/g, ' ')
      .trim();
  }

  matchDragAction(q, rawPart) {
    const actions = q.drag_actions || [];
    const cleaned = (rawPart || '').replace(/^\s*\d+\s*:\s*/, '').trim();
    const candidates = [cleaned];
    const colonIdx = cleaned.indexOf(':');
    if (colonIdx > 0) {
      candidates.push(cleaned.slice(colonIdx + 1).trim());
    }
    for (const c of candidates) {
      const nc = this.normalizeDragText(c);
      if (!nc) continue;
      const exact = actions.find(a => this.normalizeDragText(a.text_en) === nc);
      if (exact) return exact;
    }
    return null;
  }

  extractStepsEn(q) {
    const aiAns = (q.ai_verdict && (q.ai_verdict.claude_answer || q.ai_verdict.gemini_answer)) || '';
    if (aiAns && aiAns.includes('|')) {
      const parts = aiAns.split('|').map(p => p.replace(/^\s*\d+\s*:\s*/, '').trim()).filter(Boolean);
      if (parts.length >= 2) {
        return parts.map(p => {
          const matched = this.matchDragAction(q, p);
          return matched ? matched.text_en : p;
        });
      }
    }
    const exp = q.explanation_en || q.explanation_ja || q.explanation || '';
    const matches = exp.match(/Step\s*\d+\s*:\s*([^\n]+)/gi);
    if (matches && matches.length > 0) {
      return matches.map(m => m.replace(/Step\s*\d+\s*:\s*/i, '').trim());
    }
    return [];
  }

  extractSteps(q) {
    const aiAns = (q.ai_verdict && (q.ai_verdict.claude_answer || q.ai_verdict.gemini_answer)) || '';
    if (aiAns && aiAns.includes('|')) {
      const parts = aiAns.split('|').map(p => p.replace(/^\s*\d+\s*:\s*/, '').trim()).filter(Boolean);
      if (parts.length >= 2) {
        return parts.map(p => {
          const matched = this.matchDragAction(q, p);
          if (matched) {
            if (this.language === 'en') return matched.text_en;
            if (this.language === 'ja') return matched.text_ja || matched.text_en;
            return `${matched.text_ja || matched.text_en} (${matched.text_en})`;
          }
          return p;
        });
      }
    }
    const exp = q.explanation_en || q.explanation_ja || q.explanation || '';
    const matches = exp.match(/Step\s*\d+\s*:\s*([^\n]+)/gi);
    if (matches && matches.length > 0) {
      return matches.map(m => m.replace(/Step\s*\d+\s*:\s*/i, '').trim());
    }
    const verdict = q.ai_verdict && q.ai_verdict.correct_answer;
    if (verdict && verdict.includes('Step')) {
      const parts = verdict.split(/\|\s*Step\s*\d+\s*:\s*/i);
      return parts.map(p => p.replace(/^Step\s*\d+\s*:\s*/i, '').trim()).filter(Boolean);
    }
    return [q.ai_verdict ? q.ai_verdict.correct_answer : q.dump_answer].filter(Boolean);
  }

  renderSolutionHtml(q) {
    const verdict = q.ai_verdict || {};
    const isDumpWrong = verdict.is_dump_wrong;

    // Header badge
    let headerStatusHtml = '';
    const agType = verdict.agreement_type;
    if (agType === 'ai_override_dump' || isDumpWrong) {
      headerStatusHtml = `
        <div class="hero-header">
          <span class="hero-badge-tag" style="background-color:#fee2e2;color:#b91c1c;">【⚠️ AI 双模型独立纠偏】</span>
          <span class="hero-alert-badge">Claude 与 Gemini 盲测一致认为原题库【${this.escapeHtml(q.dump_answer || '原答案')}】有误，双模型独立正解如下</span>
        </div>
      `;
    } else if (agType === 'ai_split') {
      headerStatusHtml = `
        <div class="hero-header">
          <span class="hero-badge-tag" style="background-color:#fef3c7;color:#b45309;">【⚡ 双模型存在分歧】</span>
          <span class="hero-alert-badge" style="color:#b45309;">Claude 与 Gemini 独立推理结论不同，请对比下方两方独立解析</span>
        </div>
      `;
    } else if (agType === 'image_only') {
      headerStatusHtml = `
        <div class="hero-header">
          <span class="hero-badge-tag">【🖼️ 图解题 · 原卷参考】</span>
          <span class="hero-agree-badge">选项位于原图截图内，以原图与社区高赞为准</span>
        </div>
      `;
    } else {
      headerStatusHtml = `
        <div class="hero-header">
          <span class="hero-badge-tag">【✓ 双模型盲测一致】</span>
          <span class="hero-agree-badge">✓ Claude 与 Gemini 独立盲测一致认可（与题库吻合）</span>
        </div>
      `;
    }

    // Hero Answer Content depending on question type
    let heroAnswerContent = '';
    if (q.type === 'single_choice' || q.type === 'exhibit_choice') {
      const targetKey = (verdict.correct_answer || q.dump_answer || '').trim();
      const opt = (q.options || []).find(o => o.key.toUpperCase() === targetKey.toUpperCase());
      let optText = '';
      if (opt) {
        if (this.language === 'en') optText = opt.text_en;
        else if (this.language === 'ja') optText = opt.text_ja || opt.text_en;
        else optText = `${opt.text_ja || opt.text_en} (${opt.text_en})`;
      }
      heroAnswerContent = `
        <div class="mcq-hero-answer">
          <div class="mcq-hero-letter">${this.escapeHtml(targetKey)}</div>
          <div class="mcq-hero-text">${this.escapeHtml(targetKey)}. ${this.escapeHtml(optText || targetKey)}</div>
        </div>
      `;
    } else if (q.type === 'multi_choice') {
      const targetKeys = (verdict.correct_answer || q.dump_answer || '').trim();
      const matchedOpts = (q.options || []).filter(o => targetKeys.toUpperCase().includes(o.key.toUpperCase()));
      heroAnswerContent = `
        <div style="display:flex;flex-direction:column;gap:0.6rem;">
          <div style="font-size:0.95rem;font-weight:700;color:#065f46;">多选题正解组合: ${this.escapeHtml(targetKeys)}</div>
          ${matchedOpts.map(opt => {
        const optText = (this.language === 'en') ? opt.text_en : (opt.text_ja || opt.text_en);
        return `
              <div class="hotspot-hero-item">
                <span class="mcq-hero-letter" style="width:32px;height:32px;min-width:32px;font-size:1.1rem;">${opt.key}</span>
                <span class="hero-box-val" style="font-size:1rem;">${this.escapeHtml(optText)}</span>
              </div>
            `;
      }).join('')}
        </div>
      `;
    } else if (q.type === 'hotspot') {
      if (q.hotspot_boxes && q.hotspot_boxes.length > 0) {
        heroAnswerContent = `
          <div class="hotspot-hero-grid">
            ${q.hotspot_boxes.map(box => `
              <div class="hotspot-hero-item">
                <span class="hero-box-tag">Box ${box.box_id}</span>
                <span class="hero-box-val">${this.escapeHtml(box.answer)}</span>
                <span class="hero-box-title">${this.language === 'en' ? this.escapeHtml(box.title_en) : this.escapeHtml(box.title_ja || box.title_en)}</span>
              </div>
            `).join('')}
          </div>
        `;
      } else {
        heroAnswerContent = `
          <div class="hotspot-hero-grid">
            <div class="hero-summary-text">
              ${this.escapeHtml(verdict.correct_answer || q.dump_answer)}
            </div>
            <div style="font-size:0.85rem;color:var(--text-muted);margin-top:0.3rem;">
              💡 对应下方【官方解答图示】中的绿框选中项
            </div>
          </div>
        `;
      }
    } else if (q.type === 'drag_drop') {
      const steps = this.extractSteps(q);
      heroAnswerContent = `
        <div class="drag-hero-steps">
          ${steps.map((step, idx) => `
            <div class="drag-hero-step-row">
              <span class="hero-step-num">Step ${idx + 1}</span>
              <span class="hero-step-action">${this.escapeHtml(step)}</span>
            </div>
          `).join('')}
        </div>
      `;
    }

    // Solution Images (Answer diagrams) - PROMINENTLY DISPLAYED DIRECTLY UNDER HERO ANSWER
    let answerImagesHtml = '';
    if (q.answer_images && q.answer_images.length > 0) {
      answerImagesHtml = `
        <div class="hero-solution-image-card" style="margin-top: 1.25rem;">
          <div style="font-size: 0.9rem; font-weight: 700; color: var(--text-primary); margin-bottom: 0.75rem; display: flex; align-items: center; gap: 0.5rem;">
            <span>🖼️ 官方解答标准图示 (Official Solution Exhibit - 对应上图绿框标注)</span>
          </div>
          <div class="answer-images-grid">
            ${q.answer_images.map(img => `
              <div class="image-wrapper" onclick="window.mbApp.openLightbox('./${img}')">
                <img src="./${img}" alt="Solution Exhibit" loading="lazy" />
                <div class="zoom-hint">🔍 点击放大图片</div>
              </div>
            `).join('')}
          </div>
        </div>
      `;
    }

    // Community votes
    let votesHtml = '';
    if (q.community_votes && Object.keys(q.community_votes).length > 0) {
      votesHtml = `
        <div class="vote-distribution" style="margin-top: 1.25rem;">
          <div class="vote-title">👥 社区投票分布 (Community Votes):</div>
          <div class="vote-bars">
            ${Object.entries(q.community_votes).map(([key, val]) => `
              <div class="vote-bar-item">
                <span class="vote-key">${key}</span>
                <div class="vote-progress-track">
                  <div class="vote-progress-fill" style="width: ${val};"></div>
                </div>
                <span class="vote-pct">${val}</span>
              </div>
            `).join('')}
          </div>
        </div>
      `;
    }

    // Comments section
    let commentsHtml = '';
    if (q.comments && q.comments.length > 0) {
      commentsHtml = `
        <div class="comments-section" style="margin-top: 1.25rem;">
          <div class="section-title">💬 社区高赞讨论精选 (${q.comments.length} 条):</div>
          <div class="comments-list">
            ${q.comments.map(c => `
              <div class="comment-item">
                <div class="comment-header">
                  <span class="comment-user">👤 ${this.escapeHtml(c.user)}</span>
                  <span class="comment-time">${c.time}</span>
                  ${c.selected_answer ? `<span class="badge badge-blue">选择: ${this.escapeHtml(c.selected_answer)}</span>` : ''}
                  <span class="comment-upvotes">▲ ${c.upvotes}</span>
                </div>
                <div class="comment-body">${this.escapeHtml(c.text)}</div>
              </div>
            `).join('')}
          </div>
        </div>
      `;
    }

    const aiAnalysis = (this.language === 'en') ? (verdict.analysis_en || '') : (verdict.analysis_ja || verdict.analysis_en || '');
    const aiConcept = (this.language === 'en') ? (verdict.concept_en || '') : (verdict.concept_ja || verdict.concept_en || '');
    const aiStrategy = (this.language === 'en') ? (verdict.strategy_en || '') : (verdict.strategy_ja || verdict.strategy_en || '');
    const trapClarification = (this.language === 'en') ? (verdict.trap_clarification_en || '') : (verdict.trap_clarification_ja || verdict.trap_clarification_en || '');
    const finalVerdictText = (this.language === 'en') ? (verdict.verification_verdict_en || '') : (verdict.verification_verdict_ja || verdict.verification_verdict_en || '');

    // Box breakdowns for hotspot questions
    let boxBreakdownsHtml = '';
    if (verdict.box_breakdowns && verdict.box_breakdowns.length > 0) {
      boxBreakdownsHtml = `
        <div class="box-breakdowns-container">
          <div style="font-weight:700;font-size:0.95rem;color:var(--text-primary);margin-bottom:0.4rem;display:flex;align-items:center;gap:0.4rem;">
            <span>🔍 逐空深度核验与排除法对答案:</span>
          </div>
          ${verdict.box_breakdowns.map(b => {
        const req = (this.language === 'en') ? b.requirement_en : (b.requirement_ja || b.requirement_en);
        const why = (this.language === 'en') ? b.why_en : (b.why_ja || b.why_en);
        const whyNot = (this.language === 'en') ? (b.why_not_en || b.why_not_ja) : (b.why_not_ja || b.why_not_en);
        return `
              <div class="box-breakdown-card">
                <div class="bb-header">
                  <div class="bb-tag-answer">
                    <span class="bb-badge">Box ${b.box_id}</span>
                    <span class="bb-answer-text">${this.escapeHtml(b.answer)}</span>
                  </div>
                </div>
                <div class="bb-requirement">
                  <strong>🎯 对应题目要求:</strong> ${this.escapeHtml(req)}
                </div>
                <div class="bb-why-row">
                  <span style="color:#059669;font-weight:700;min-width:75px;">✅ 为何选它:</span>
                  <span>${this.escapeHtml(why)}</span>
                </div>
                ${whyNot ? `
                  <div class="bb-whynot-row">
                    <span style="color:#dc2626;font-weight:700;min-width:75px;">❌ 排除干扰:</span>
                    <span>${this.escapeHtml(whyNot)}</span>
                  </div>
                ` : ''}
              </div>
            `;
      }).join('')}
        </div>
      `;
    }

    // Comprehensive AI Thought Card
    const aiThoughtCardHtml = `
      <div class="ai-thought-card">
        <div class="ai-thought-header">
          <div class="ai-thought-title-group">
            <span class="ai-thought-icon">🧠</span>
            <div>
              <div class="ai-thought-title">AI 深度思考与逐项核验 (AI Reasoning & Step-by-Step Verification)</div>
              <div class="ai-thought-subtitle">基于微软官方技术标准 (Microsoft Learn)、考纲逻辑与社区高频争议全方位对标</div>
            </div>
          </div>
          ${aiConcept ? `<span class="badge badge-purple" style="font-size:0.8rem;padding:0.25rem 0.6rem;">${this.escapeHtml(aiConcept)}</span>` : ''}
        </div>

        ${aiStrategy ? `
          <div class="ai-strategy-box">
            <div class="ai-strategy-title">
              <span>💭 题意脉络与解题核心思路:</span>
            </div>
            <div>${this.escapeHtml(aiStrategy)}</div>
          </div>
        ` : ''}

        ${boxBreakdownsHtml}

        ${aiAnalysis ? `
          <div class="ai-analysis-block" style="margin-bottom: 1rem; border-left-color: #6366f1;">
            <div class="analysis-header" style="color: #4f46e5;">
              <span class="analysis-icon">💡</span>
              <span class="analysis-title">考点核心剖析与技术要领</span>
            </div>
            <div class="analysis-body">
              ${aiAnalysis.replace(/\n/g, '<br/>')}
            </div>
          </div>
        ` : ''}

        ${trapClarification ? `
          <div class="ai-trap-box">
            <div class="ai-trap-title">
              <span>⚠️ 考场避坑要点与高频争议对标</span>
            </div>
            <div>${this.escapeHtml(trapClarification)}</div>
          </div>
        ` : ''}

        ${finalVerdictText ? `
          <div class="ai-verdict-banner ${isDumpWrong ? 'alert' : ''}">
            <span>${isDumpWrong ? '🚨' : '🎯'}</span>
            <span>${this.escapeHtml(finalVerdictText)}</span>
          </div>
        ` : ''}
      </div>
    `;

    return `
      <div class="solution-card">
        <!-- 1. HERO ANSWER BANNER (INSTANT CLARITY) -->
        <div class="solution-hero-banner">
          ${headerStatusHtml}
          ${heroAnswerContent}
        </div>

        <!-- 2. OFFICIAL SOLUTION EXHIBIT IMAGE (DIRECTLY UNDER ANSWER) -->
        ${answerImagesHtml}

        <!-- 3. AI REASONING & STEP-BY-STEP VERIFICATION -->
        ${aiThoughtCardHtml}

        <!-- 4. OFFICIAL KNOWLEDGE EXPLANATION -->
        ${(q.explanation_ja || q.explanation_en || q.explanation) ? `
          <div class="official-explanation" style="margin-top: 1.25rem;">
            <div class="section-title">📖 知识点详解与考点延伸:</div>
            <div class="exp-text">${this.escapeHtml((this.language === 'ja' ? (q.explanation_ja || q.explanation_en) : (q.explanation_en || q.explanation_ja)) || q.explanation).replace(/\n/g, '<br/>')}</div>
          </div>
        ` : ''}

        <!-- 5. COMMUNITY VOTES & DISCUSSIONS -->
        ${votesHtml}
        ${commentsHtml}

        <!-- 6. MICROSOFT LEARN REFERENCES -->
        ${q.reference_urls && q.reference_urls.length > 0 ? `
          <div class="references-section" style="margin-top: 1.25rem;">
            <div class="section-title">🔗 微软官方文档参考 (Microsoft Learn):</div>
            <ul>
              ${q.reference_urls.map(url => `
                <li><a href="${url}" target="_blank" rel="noopener noreferrer">${url}</a></li>
              `).join('')}
            </ul>
          </div>
        ` : ''}
      </div>
    `;
  }

  handleOptionClick(key, isMulti) {
    const card = document.querySelector(`.option-card[data-key="${key}"]`);
    if (!card) return;

    if (isMulti) {
      window.appInteractions.handleMultiToggle(key, (selectedKeys) => {
        document.querySelectorAll('.option-card').forEach(c => {
          c.classList.toggle('selected', selectedKeys.includes(c.dataset.key));
        });
      });
    } else {
      window.appInteractions.handleSingleSelect(key, (selectedKey) => {
        document.querySelectorAll('.option-card').forEach(c => {
          c.classList.toggle('selected', c.dataset.key === selectedKey);
        });
      });
    }
  }

  submitPracticeAnswer() {
    const q = this.getCurrentQuestion();
    if (!q) return;

    const grade = window.appInteractions.gradeQuestion(q);
    window.appStorage.recordAnswer(q.id, grade.userAnswer, grade.isCorrect, 'practice');

    // Highlight options for choice questions
    document.querySelectorAll('.option-card').forEach(card => {
      const k = card.dataset.key;
      const targetAns = (q.ai_verdict && q.ai_verdict.correct_answer) ? q.ai_verdict.correct_answer.toUpperCase() : '';
      if (targetAns.includes(k)) {
        card.classList.add('correct-answer');
      } else if (card.classList.contains('selected')) {
        card.classList.add('wrong-answer');
      }
    });

    // Highlight and evaluate native hotspot dropdowns
    if (q.type === 'hotspot' && q.hotspot_boxes) {
      q.hotspot_boxes.forEach(box => {
        const selectEl = document.getElementById(`hotspot-select-${box.box_id}`);
        const feedbackEl = document.getElementById(`feedback-box-${box.box_id}`);
        const userVal = ((selectEl && selectEl.value) ? selectEl.value : (this.userHotspotAnswers[box.box_id] || '')).trim();
        const ansIdx = (box.options || []).findIndex(o => o.trim().toLowerCase() === box.answer.trim().toLowerCase());
        const ansJa = (ansIdx >= 0 && box.options_ja && box.options_ja[ansIdx]) ? box.options_ja[ansIdx].trim() : '';
        const isCorrect = !!userVal && (
          userVal.toLowerCase() === box.answer.trim().toLowerCase() ||
          (ansJa && userVal.toLowerCase() === ansJa.toLowerCase())
        );

        if (selectEl) {
          selectEl.classList.remove('select-correct', 'select-wrong');
          selectEl.classList.add(isCorrect ? 'select-correct' : 'select-wrong');
        }
        if (feedbackEl) {
          if (isCorrect) {
            feedbackEl.innerHTML = `<span class="feedback-badge correct">✓ 选项正确</span>`;
          } else {
            const dispAns = (this.language !== 'en' && ansJa && ansJa !== box.answer)
              ? `${ansJa} (${box.answer})`
              : box.answer;
            feedbackEl.innerHTML = `
              <span class="feedback-badge wrong">✗ 未答对</span>
              <span class="feedback-correct-val">正解: <strong>${this.escapeHtml(dispAns)}</strong></span>
            `;
          }
        }
      });
    }

    // Highlight and evaluate drag_drop slots per-slot
    if (q.type === 'drag_drop' && grade.slotResults) {
      grade.slotResults.forEach(sr => {
        const slotEl = document.querySelector(`.drop-slot[data-slot-index="${sr.slotIndex}"]`);
        const fbEl = document.getElementById(`drag-feedback-${sr.slotIndex}`);
        if (slotEl) {
          slotEl.classList.remove('slot-correct', 'slot-wrong');
          slotEl.classList.add(sr.isCorrect ? 'slot-correct' : 'slot-wrong');
        }
        if (fbEl) {
          if (sr.isCorrect) {
            fbEl.innerHTML = `<span class="feedback-badge correct">✓ 正确</span>`;
          } else if (sr.expectedText) {
            const matched = this.matchDragAction(q, sr.expectedText);
            const dispAns = matched
              ? (this.language === 'en' ? matched.text_en : (matched.text_ja || matched.text_en))
              : sr.expectedText;
            fbEl.innerHTML = `<span class="feedback-badge wrong">✗ 正解: ${this.escapeHtml(dispAns)}</span>`;
          } else {
            fbEl.innerHTML = `<span class="feedback-badge wrong">✗ 未填写</span>`;
          }
        }
      });
    }

    this.answeredState = true;
    const solEl = document.getElementById('solution-container');
    if (solEl) {
      solEl.style.display = 'block';
      solEl.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }

    this.updateGlobalBadges();
  }

  applyAnswerHighlights(q) {
    if (!q) return;
    // Highlight correct options for choice questions
    document.querySelectorAll('.option-card').forEach(card => {
      const k = card.dataset.key;
      const targetAns = (q.ai_verdict && q.ai_verdict.correct_answer) ? q.ai_verdict.correct_answer.toUpperCase() : '';
      if (targetAns.includes(k)) card.classList.add('correct-answer');
    });

    // Auto-fill and highlight native hotspot dropdowns
    if (q.type === 'hotspot' && q.hotspot_boxes) {
      q.hotspot_boxes.forEach(box => {
        const selectEl = document.getElementById(`hotspot-select-${box.box_id}`);
        const feedbackEl = document.getElementById(`feedback-box-${box.box_id}`);
        if (selectEl) {
          selectEl.value = box.answer;
          selectEl.classList.remove('select-wrong');
          selectEl.classList.add('select-correct');
        }
        if (feedbackEl) {
          feedbackEl.innerHTML = `<span class="feedback-badge correct">✓ 官方正解: <strong>${this.escapeHtml(box.answer)}</strong></span>`;
        }
      });
    }
  }

  toggleReciteMode() {
    this.showAnswerImmediately = !this.showAnswerImmediately;
    localStorage.setItem('mb500_recite_mode', this.showAnswerImmediately ? 'true' : 'false');
    this.answeredState = !!this.showAnswerImmediately;
    this.renderCurrent();
  }

  updateReciteModeUi() {
    const topBtn = document.getElementById('btn-recite-mode');
    if (topBtn) {
      topBtn.className = `btn btn-sm ${this.showAnswerImmediately ? 'btn-primary' : 'btn-outline-primary'}`;
      topBtn.textContent = this.showAnswerImmediately ? '📖 背题模式: 开' : '📖 背题模式: 关';
    }
  }

  toggleRevealAnswer() {
    const q = this.getCurrentQuestion();
    if (!q) return;

    this.answeredState = !this.answeredState;
    const solEl = document.getElementById('solution-container');
    const revBtn = document.getElementById('btn-reveal-answer');
    if (revBtn) {
      revBtn.textContent = this.answeredState ? '隐藏答案解析' : '👁️ 查看正解与深度解析';
    }
    if (solEl) {
      solEl.style.display = this.answeredState ? 'block' : 'none';
      if (this.answeredState) {
        this.applyAnswerHighlights(q);
        solEl.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      }
    }
  }

  nextQuestion() {
    if (this.currentIndex < this.activeList.length - 1) {
      this.currentIndex += 1;
      this.answeredState = !!this.showAnswerImmediately;
      this.renderCurrent();
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  }

  prevQuestion() {
    if (this.currentIndex > 0) {
      this.currentIndex -= 1;
      this.answeredState = !!this.showAnswerImmediately;
      this.renderCurrent();
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  }

  jumpToQuestion(targetNum) {
    let idx = this.activeList.findIndex(q => q.id === targetNum);
    if (idx === -1) idx = this.activeList.findIndex(q => q.q_num === targetNum);
    if (idx === -1 && (this.currentMode === 'starred' || this.currentMode === 'mistakes' || this.currentMode === 'round2') && targetNum >= 1 && targetNum <= this.activeList.length) {
      idx = targetNum - 1;
    }
    if (idx !== -1) {
      this.currentIndex = idx;
      this.answeredState = !!this.showAnswerImmediately;
      this.renderCurrent();
    }
  }

  jumpToIndex(idx) {
    if (idx >= 0 && idx < this.activeList.length) {
      this.currentIndex = idx;
      this.answeredState = !!this.showAnswerImmediately;
      this.renderCurrent();
    }
  }

  jumpFromCollectionInput() {
    const inp = document.getElementById('collection-jump-input');
    if (!inp) return;
    const val = parseInt(inp.value);
    if (!isNaN(val)) this.jumpToQuestion(val);
  }

  openInPractice(qid) {
    this.filterTopic = 'all';
    this.filterType = 'all';
    this.searchQuery = '';
    const topicSel = document.getElementById('topic-select');
    const typeSel = document.getElementById('type-select');
    const searchInp = document.getElementById('search-input');
    if (topicSel) topicSel.value = 'all';
    if (typeSel) typeSel.value = 'all';
    if (searchInp) searchInp.value = '';
    this.setMode('practice');
    this.jumpToQuestion(qid);
  }

  renderQuickJumpBarHtml() {
    const labelMap = {
      starred: '⭐ 收藏夹快捷跳转',
      mistakes: '❌ 错题本快捷跳转',
      round2: '📌 二刷重点快捷跳转'
    };
    const label = labelMap[this.currentMode] || '快捷跳转';
    const curQ = this.getCurrentQuestion();
    const chips = this.activeList.map((item, idx) => {
      const activeCls = idx === this.currentIndex ? 'active' : '';
      return `<button type="button" class="quick-jump-chip ${activeCls}" onclick="window.mbApp.jumpToIndex(${idx})" title="第 ${idx + 1} 题 · Topic ${item.topic} #${item.q_num}">Q${item.id}</button>`;
    }).join('');
    return `
      <div class="quick-jump-bar">
        <div class="quick-jump-header">
          <span class="quick-jump-title">${label}（共 ${this.activeList.length} 题）</span>
          <div class="quick-jump-controls">
            <input type="number" id="collection-jump-input" class="jump-input" min="1" max="400" placeholder="题号/序号" onkeydown="if(event.key==='Enter')window.mbApp.jumpFromCollectionInput()" />
            <button type="button" class="btn btn-secondary btn-sm" onclick="window.mbApp.jumpFromCollectionInput()">跳转</button>
            ${curQ ? `<button type="button" class="btn btn-outline-primary btn-sm" onclick="window.mbApp.openInPractice(${curQ.id})" title="在完整题库练习模式中定位此题">🔗 在练习中定位</button>` : ''}
          </div>
        </div>
        <div class="quick-jump-chips">${chips}</div>
      </div>
    `;
  }

  toggleCurrentStar() {
    const q = this.getCurrentQuestion();
    if (!q) return;
    window.appStorage.toggleStar(q.id);
    this.renderCurrent();
    this.updateGlobalBadges();
  }

  toggleCurrentRound2() {
    const q = this.getCurrentQuestion();
    if (!q) return;
    window.appStorage.toggleRound2(q.id);
    this.renderCurrent();
    this.updateGlobalBadges();
  }

  markCurrentMastered() {
    const q = this.getCurrentQuestion();
    if (!q) return;
    window.appStorage.markMistakeMastered(q.id, true);
    this.nextQuestion();
    this.updateGlobalBadges();
  }

  updateProgressControls() {
    const prevBtn = document.getElementById('btn-prev');
    const nextBtn = document.getElementById('btn-next');
    const progressText = document.getElementById('progress-indicator');
    const jumpInput = document.getElementById('jump-input');

    const total = this.activeList.length;
    const cur = total > 0 ? this.currentIndex + 1 : 0;

    if (progressText) progressText.innerText = `${cur} / ${total}`;
    if (prevBtn) prevBtn.disabled = (this.currentIndex <= 0);
    if (nextBtn) nextBtn.disabled = (this.currentIndex >= total - 1);
    if (jumpInput) jumpInput.value = cur;
  }

  updateGlobalBadges() {
    const stats = window.appStorage.getStatistics(this.questions);
    const mistakeBadge = document.getElementById('badge-mistakes-count');
    const starredBadge = document.getElementById('badge-starred-count');
    const round2Badge = document.getElementById('badge-round2-count');
    const accuracyBadge = document.getElementById('header-accuracy');

    if (mistakeBadge) mistakeBadge.innerText = stats.mistakeCount;
    if (starredBadge) starredBadge.innerText = stats.starredCount;
    if (round2Badge) round2Badge.innerText = stats.round2Count;
    if (accuracyBadge) accuracyBadge.innerText = `${stats.accuracy}% (${stats.correctCount}/${stats.totalAnswered})`;
  }

  // --- Exam View ---
  renderExamHome() {
    const container = document.getElementById('exam-container');
    container.innerHTML = `
      <div class="exam-home-card">
        <div class="exam-header-banner">
          <h2>🎯 MB-500 全真模拟考试系统</h2>
          <p>模拟微软官方考试环境：700分及格 (总分1000分)，题型全真模拟，考后出具深度分析报告</p>
        </div>

        <div class="exam-modes-grid">
          <div class="mode-card" onclick="window.mbApp.startExamWithConfig('standard')">
            <div class="mode-icon">🏆</div>
            <h3>标准全真模考</h3>
            <p>50道精选题，随机全题库抽取，限时 120 分钟</p>
            <span class="btn btn-primary">立即开始 (50题)</span>
          </div>

          <div class="mode-card" onclick="window.mbApp.startExamWithConfig('quick')">
            <div class="mode-icon">⚡</div>
            <h3>快速高频自测</h3>
            <p>20道高频必考题，碎片化时间自测，限时 30 分钟</p>
            <span class="btn btn-outline-primary">快速开始 (20题)</span>
          </div>

          <div class="mode-card" onclick="window.mbApp.startExamWithConfig('all')">
            <div class="mode-icon">💯</div>
            <h3>400 题全题库马拉松</h3>
            <p>从第 1 题到 400 题按顺序全部通刷一遍，检验终极掌握率</p>
            <span class="btn btn-outline-primary">顺序通刷 (400题)</span>
          </div>

          <div class="mode-card" onclick="window.mbApp.startExamWithConfig('all_random')">
            <div class="mode-icon">🔀</div>
            <h3>400 题乱序全库挑战</h3>
            <p>打乱全部 400 题顺序随机出题，彻底防“背位置”假掌握</p>
            <span class="btn btn-outline-primary">乱序全刷 (400题)</span>
          </div>

          <div class="mode-card" onclick="window.mbApp.startExamWithConfig('mistakes')">
            <div class="mode-icon">❌</div>
            <h3>错题巩固专项考</h3>
            <p>只考当前错题本里的薄弱题目，各个击破</p>
            <span class="btn btn-outline-primary">错题专项</span>
          </div>
        </div>

        <div class="exam-header-banner" style="margin-top: 1.75rem; padding: 1rem 1.25rem;">
          <h3 style="margin:0 0 0.35rem 0;">🏢 Case Study 真实案例专项模考（同背景连续出题）</h3>
          <p style="margin:0;font-size:0.9rem;">按真实考试形式，同一家公司背景连续作答所有关联题目，再也不用跨题翻找背景</p>
        </div>

        <div class="exam-modes-grid">
          <div class="mode-card" onclick="window.mbApp.startExamWithConfig('cs_munson')">
            <div class="mode-icon">🥒</div>
            <h3>Case Study 1: Munson's Pickles</h3>
            <p>AX 2009 升级至 D365 Finance、SFTP 货运集成与窗体/实体扩展</p>
            <span class="btn btn-outline-primary">开始案例 1 (13题)</span>
          </div>

          <div class="mode-card" onclick="window.mbApp.startExamWithConfig('cs_adatum')">
            <div class="mode-icon">🏭</div>
            <h3>Case Study 2: ADatum Corp</h3>
            <p>铝业系统升级、销售订单性能、打印管理与工作流/集成</p>
            <span class="btn btn-outline-primary">开始案例 2 (10题)</span>
          </div>

          <div class="mode-card" onclick="window.mbApp.startExamWithConfig('cs_wideworld')">
            <div class="mode-icon">🌐</div>
            <h3>Case Study 3: Wide World</h3>
            <p>Vendor Exclusion List 供应商排除列表、直发采购单与工资集成</p>
            <span class="btn btn-outline-primary">开始案例 3 (16题)</span>
          </div>

          <div class="mode-card" onclick="window.mbApp.startExamWithConfig('cs_bestforyou')">
            <div class="mode-icon">🧴</div>
            <h3>Case Study 4: Best For You</h3>
            <p>First Up 现金折扣扩展 (CashDisc / FinanceExt)、报表与月结批处理</p>
            <span class="btn btn-outline-primary">开始案例 4 (7题)</span>
          </div>

          <div class="mode-card" onclick="window.mbApp.startExamWithConfig('cs_all')">
            <div class="mode-icon">📚</div>
            <h3>全部 Case Study 连刷</h3>
            <p>按 Case 1 ➔ Case 2 ➔ Case 3 ➔ Case 4 顺序一次刷完全部 46 道案例题</p>
            <span class="btn btn-primary">全部连刷 (46题)</span>
          </div>

          <div class="mode-card" onclick="window.mbApp.startExamWithConfig('yn_all')">
            <div class="mode-icon">✅</div>
            <h3>判断正误对比专项</h3>
            <p>把全部 56 道 Yes/No・True/False 题按“同背景双胞胎”排在一起，对比秒杀</p>
            <span class="btn btn-outline-primary">开始对比刷题 (56题)</span>
          </div>

          <div class="mode-card" onclick="window.mbApp.startExamWithConfig('yn_yes')">
            <div class="mode-icon">🎯</div>
            <h3>判断正误只背 Yes 合集</h3>
            <p>精选全部 13 道最终答案为 Yes 的题，记住这 13 个对的，其余双胞胎全选 No</p>
            <span class="btn btn-primary">只背 Yes (13题)</span>
          </div>

          <div class="mode-card" onclick="window.mbApp.startExamWithConfig('mix_core')">
            <div class="mode-icon">🔥</div>
            <h3>高频精选常规专题</h3>
            <p>集中收纳两份精简题库里的全部 49 道核心常规母题，适合考前快速复盘</p>
            <span class="btn btn-primary">开始专项 (49题)</span>
          </div>
        </div>

        <div class="recent-exams-section">
          <h3>📜 历史模考记录 (${window.appStorage.exams.length})</h3>
          ${this.renderRecentExamsHtml()}
        </div>
      </div>
    `;
  }

  renderRecentExamsHtml() {
    if (window.appStorage.exams.length === 0) {
      return '<p class="text-muted">暂无模考记录，点击上方卡片开启你的第一次全真模拟！</p>';
    }

    return `
      <div class="exam-records-table">
        <table>
          <thead>
            <tr>
              <th>时间</th>
              <th>模式</th>
              <th>总分 / 状态</th>
              <th>正确率</th>
              <th>用时</th>
            </tr>
          </thead>
          <tbody>
            ${window.appStorage.exams.slice(0, 5).map(e => `
              <tr>
                <td>${new Date(e.timestamp).toLocaleDateString()} ${new Date(e.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</td>
                <td><span class="badge badge-blue">${e.mode}</span></td>
                <td>
                  <strong class="${e.passed ? 'text-success' : 'text-danger'}">
                    ${e.scaledScore} / 1000 (${e.passed ? 'PASS 优秀' : 'FAIL 未及格'})
                  </strong>
                </td>
                <td>${e.accuracy}% (${e.correctCount}/${e.totalQuestions})</td>
                <td>${e.timeSpentFormatted}</td>
              </tr>
            `).join('')}
          </tbody>
        </table>
      </div>
    `;
  }

  startExamWithConfig(mode) {
    window.appExam.startExam(this.questions, { mode });
    window.appExam.onTick = (timeStr) => {
      const timerEl = document.getElementById('exam-timer');
      if (timerEl) timerEl.innerText = `⏱️ ${timeStr}`;
    };
    this.renderExamInterface();
  }

  renderExamInterface() {
    const exam = window.appExam;
    const q = exam.questions[exam.currentIndex];
    const container = document.getElementById('exam-container');

    const questionBodyHtml = q.case_summary
      ? this.renderCaseStudyQuestionHtml(q)
      : (this.language === 'en'
          ? this.escapeHtml(q.question_en)
          : (this.language === 'ja'
              ? this.escapeHtml(q.question_ja || q.question_en)
              : `<div class="bilingual-block"><div class="bilingual-ja">${this.escapeHtml(q.question_ja || q.question_en)}</div><div class="bilingual-en">${this.escapeHtml(q.question_en)}</div></div>`));

    const hasExhibitInImg = (q.answer_images && q.answer_images.length >= 2) ||
      /following\s+(code|table|exhibit|x\+\+|output|xml|json)/i.test(q.question_en || '');
    let examImagesHtml = '';
    if (q.question_images && q.question_images.length > 0 && !(q.type === 'hotspot' && q.hotspot_boxes && q.hotspot_boxes.length > 0 && !hasExhibitInImg)) {
      examImagesHtml = q.question_images.map(img => `<img src="./${img}" class="exam-img" onclick="window.mbApp.openLightbox('./${img}')" />`).join('');
    }

    let examInteractiveHtml = '';
    if (q.type === 'drag_drop') {
      examInteractiveHtml = `<div class="interactive-area" id="exam-interactive-container">${this.renderDragDropHtml(q)}</div>`;
    } else if (q.type === 'hotspot' && q.hotspot_boxes && q.hotspot_boxes.length > 0) {
      this.userHotspotAnswers = { ...(exam.userAnswers[exam.currentIndex]?.hotspot || {}) };
      examInteractiveHtml = `<div class="interactive-area" id="exam-interactive-container">${this.renderHotspotHtml(q)}</div>`;
    } else {
      examInteractiveHtml = `
        <div class="exam-options">
          ${(q.options || []).map(opt => `
            <div class="option-card ${(exam.userAnswers[exam.currentIndex]?.selected || '').includes(opt.key) ? 'selected' : ''}" 
                 onclick="window.mbApp.selectExamOption('${opt.key}', ${q.type === 'multi_choice'})">
              <div class="option-indicator">${opt.key}</div>
              <div class="option-content">${this.language === 'en' ? this.escapeHtml(opt.text_en) : this.escapeHtml(opt.text_ja || opt.text_en)}</div>
            </div>
          `).join('')}
        </div>
      `;
    }

    container.innerHTML = `
      <div class="exam-active-layout">
        <div class="exam-top-bar">
          <div class="exam-meta">
            <span>第 <strong>${exam.currentIndex + 1}</strong> / ${exam.questions.length} 题</span>
            <span class="badge badge-blue">Topic ${q.topic}</span>
          </div>
          <div class="exam-timer" id="exam-timer">⏱️ ${exam.formatTime(exam.timeRemaining)}</div>
          <div class="exam-top-actions">
            <button class="btn btn-sm btn-outline-warning" onclick="window.mbApp.toggleExamFlag()">
              ${exam.flagged.has(exam.currentIndex) ? '🚩 已标记' : '⚐ 标记本题'}
            </button>
            <button class="btn btn-sm btn-danger" onclick="window.mbApp.confirmSubmitExam()">
              提交交卷
            </button>
          </div>
        </div>

        <div class="exam-card">
          <div class="question-body">
            <div class="question-text">${this.formatCodeSnippets(questionBodyHtml)}</div>
            ${examImagesHtml}
          </div>

          ${examInteractiveHtml}
        </div>

        <div class="exam-nav-bar">
          <button class="btn btn-secondary" onclick="window.mbApp.examPrev()" ${exam.currentIndex === 0 ? 'disabled' : ''}>上一题</button>
          <button class="btn btn-outline-primary" onclick="window.mbApp.togglePaletteDrawer()">📑 答题卡</button>
          <button class="btn btn-primary" onclick="window.mbApp.examNext()" ${exam.currentIndex === exam.questions.length - 1 ? 'disabled' : ''}>下一题</button>
        </div>

        <div class="palette-drawer" id="palette-drawer" style="display:none;">
          <div class="palette-grid">
            ${exam.questions.map((_, i) => {
      const isAnswered = !!(exam.userAnswers[i] && exam.userAnswers[i].selected);
      const isFlag = exam.flagged.has(i);
      const isCurrent = (i === exam.currentIndex);
      return `
                <div class="palette-item ${isAnswered ? 'answered' : ''} ${isFlag ? 'flagged' : ''} ${isCurrent ? 'current' : ''}"
                     onclick="window.mbApp.examJump(${i})">
                  ${i + 1}
                </div>
              `;
    }).join('')}
          </div>
        </div>
      </div>
    `;

    if (q.type === 'drag_drop') {
      const containerEl = document.getElementById('exam-interactive-container');
      const savedPlacements = exam.userAnswers[exam.currentIndex]?.placements || {};
      window.appInteractions.setupDragAndDrop(containerEl, q, (placements) => {
        const keys = Object.keys(placements).sort((a, b) => Number(a) - Number(b));
        const sel = keys.map(k => `${parseInt(k) + 1}: ${placements[k].text}`).join(', ');
        exam.recordAnswer(exam.currentIndex, { placements: { ...placements }, selected: sel });
      });
      Object.entries(savedPlacements).forEach(([slotIdx, item]) => {
        if (item && item.id) {
          window.appInteractions.placeItemInSlot(item.id, slotIdx, containerEl, null);
        }
      });
    }
  }

  selectExamOption(key, isMulti) {
    const exam = window.appExam;
    const cur = exam.userAnswers[exam.currentIndex]?.selected || '';

    let nextAns = '';
    if (isMulti) {
      const set = new Set(cur.split(''));
      if (set.has(key)) set.delete(key);
      else set.add(key);
      nextAns = Array.from(set).sort().join('');
    } else {
      nextAns = key;
    }

    exam.recordAnswer(exam.currentIndex, { selected: nextAns });
    this.renderExamInterface();
  }

  toggleExamFlag() {
    window.appExam.toggleFlag(window.appExam.currentIndex);
    this.renderExamInterface();
  }

  togglePaletteDrawer() {
    const drawer = document.getElementById('palette-drawer');
    if (drawer) drawer.style.display = drawer.style.display === 'none' ? 'block' : 'none';
  }

  examJump(i) {
    window.appExam.currentIndex = i;
    this.renderExamInterface();
  }

  examNext() {
    if (window.appExam.currentIndex < window.appExam.questions.length - 1) {
      window.appExam.currentIndex += 1;
      this.renderExamInterface();
    }
  }

  examPrev() {
    if (window.appExam.currentIndex > 0) {
      window.appExam.currentIndex -= 1;
      this.renderExamInterface();
    }
  }

  confirmSubmitExam() {
    const answeredCount = Object.values(window.appExam.userAnswers).filter(a => a && a.selected).length;
    const unanswered = window.appExam.questions.length - answeredCount;
    let msg = '确定要提交试卷吗？';
    if (unanswered > 0) {
      msg = `您还有 ${unanswered} 道题未作答，确定要现在交卷吗？`;
    }
    if (confirm(msg)) {
      const result = window.appExam.submitExam();
      this.renderExamResult(result);
    }
  }

  renderExamResult(result) {
    const container = document.getElementById('exam-container');
    container.innerHTML = `
      <div class="exam-result-card">
        <div class="result-banner ${result.passed ? 'banner-pass' : 'banner-fail'}">
          <div class="result-score-circle">
            <span class="score-num">${result.scaledScore}</span>
            <span class="score-total">/ 1000</span>
          </div>
          <div class="result-info">
            <h2>${result.passed ? '🎉 恭喜！模拟考试通过 (PASS)' : '💪 遗憾未通过 (FAIL)'}</h2>
            <p>微软及格线为 700 分。正确率: <strong>${result.accuracy}%</strong> (${result.correctCount}/${result.totalQuestions}) · 耗时: ${result.timeSpentFormatted}</p>
          </div>
        </div>

        <div class="result-actions">
          <button class="btn btn-primary" onclick="window.mbApp.startExamWithConfig('standard')">🔄 再来一套模考</button>
          <button class="btn btn-outline-danger" onclick="window.mbApp.setMode('mistakes')">❌ 查看错题本 (${result.wrongCount}道)</button>
          <button class="btn btn-secondary" onclick="window.mbApp.setMode('practice')">返回自由练习</button>
        </div>

        <div class="topic-breakdown-card">
          <h3>📊 各章节掌握率分析 (Topic Breakdown)</h3>
          <div class="topic-bars-list">
            ${result.topicBreakdown.map(tb => {
      const pct = tb.total > 0 ? Math.round((tb.correct / tb.total) * 100) : 0;
      return `
                <div class="topic-break-row">
                  <span class="t-name">Topic ${tb.topic}: ${tb.name}</span>
                  <div class="t-bar-wrap">
                    <div class="t-bar-fill" style="width: ${pct}%;"></div>
                  </div>
                  <span class="t-pct">${pct}% (${tb.correct}/${tb.total})</span>
                </div>
              `;
    }).join('')}
          </div>
        </div>
      </div>
    `;
  }

  // --- Statistics View ---
  renderStats() {
    const container = document.getElementById('stats-container');
    const stats = window.appStorage.getStatistics(this.questions);

    container.innerHTML = `
      <div class="stats-view-card">
        <h2>📈 学习刷题总览与数据分析</h2>
        
        <div class="stats-kpi-grid">
          <div class="kpi-card">
            <div class="kpi-val">${stats.totalAnswered} / ${stats.totalQuestions}</div>
            <div class="kpi-label">已刷题数 (完成度 ${Math.round(stats.totalAnswered / stats.totalQuestions * 100)}%)</div>
          </div>
          <div class="kpi-card">
            <div class="kpi-val text-success">${stats.accuracy}%</div>
            <div class="kpi-label">综合正确率 (${stats.correctCount} 正确)</div>
          </div>
          <div class="kpi-card">
            <div class="kpi-val text-danger">${stats.mistakeCount}</div>
            <div class="kpi-label">待攻克错题</div>
          </div>
          <div class="kpi-card">
            <div class="kpi-val text-warning">${stats.starredCount}</div>
            <div class="kpi-label">收藏重点题</div>
          </div>
        </div>

        <div class="topic-stats-section">
          <h3>📚 20 个章节深度掌握率</h3>
          <div class="topic-stats-grid">
            ${stats.topicStats.map(ts => {
      const pct = ts.answered > 0 ? Math.round((ts.correct / ts.answered) * 100) : 0;
      return `
                <div class="topic-stat-box">
                  <div class="ts-header">
                    <strong>Topic ${ts.topic}</strong>
                    <span>${ts.answered}/${ts.total} 题</span>
                  </div>
                  <div class="ts-name">${ts.name_ja}</div>
                  <div class="ts-bar-track">
                    <div class="ts-bar-fill" style="width: ${pct}%;"></div>
                  </div>
                  <div class="ts-footer">正确率: <strong>${pct}%</strong></div>
                </div>
              `;
    }).join('')}
          </div>
        </div>

        <div class="data-manage-section">
          <h3>💾 进度备份与跨设备同步</h3>
          <p>在电脑刷完题后，可导出进度文件，在手机端一键导入，无缝随时随地继续刷题！</p>
          <div class="data-actions">
            <button class="btn btn-outline-primary" onclick="window.mbApp.exportProgress()">📤 导出我的刷题数据</button>
            <button class="btn btn-outline-secondary" onclick="window.mbApp.importProgressPrompt()">📥 导入刷题数据</button>
            <button class="btn btn-outline-danger" onclick="window.mbApp.resetAllProgress()">🗑️ 重置所有做题记录</button>
          </div>
        </div>
      </div>
    `;
  }

  exportProgress() {
    const dataStr = window.appStorage.exportData();
    const blob = new Blob([dataStr], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `mb500_backup_${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
  }

  importProgressPrompt() {
    const jsonStr = prompt('请粘贴导出的 JSON 刷题数据：');
    if (jsonStr) {
      if (window.appStorage.importData(jsonStr)) {
        alert('🎉 导入成功！正在刷新数据...');
        location.reload();
      } else {
        alert('❌ 导入失败，请检查数据格式是否正确。');
      }
    }
  }

  resetAllProgress() {
    if (confirm('⚠️ 警告：确定要重置所有做题历史和错题记录吗？此操作无法撤销！')) {
      window.appStorage.clearProgress();
      location.reload();
    }
  }

  // --- Lightbox Modal ---
  openLightbox(imgSrc) {
    const modal = document.getElementById('lightbox-modal');
    const imgEl = document.getElementById('lightbox-img');
    if (modal && imgEl) {
      imgEl.src = imgSrc;
      modal.style.display = 'flex';
    }
  }

  closeLightbox() {
    const modal = document.getElementById('lightbox-modal');
    if (modal) modal.style.display = 'none';
  }

  // --- Utilities ---
  escapeHtml(str) {
    if (str === null || str === undefined) return '';
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#039;');
  }

  formatCodeSnippets(text) {
    if (!text) return '';
    // Format simple indentation / linebreaks
    return text.replace(/\n/g, '<br/>');
  }

  setupEventListeners() {
    // Mode navigation (desktop + mobile)
    document.querySelectorAll('.nav-item, .mobile-nav-item').forEach(el => {
      el.addEventListener('click', () => {
        this.setMode(el.dataset.mode);
        window.scrollTo({ top: 0, behavior: 'smooth' });
      });
    });

    // Language toggle buttons
    document.querySelectorAll('.lang-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        this.setLanguage(btn.dataset.lang);
      });
    });

    // Theme toggle
    const themeBtn = document.getElementById('theme-toggle-btn');
    if (themeBtn) {
      themeBtn.addEventListener('click', () => {
        this.applyTheme(this.theme === 'dark' ? 'light' : 'dark', true);
      });
    }

    // Filter selects
    const topicSel = document.getElementById('topic-select');
    if (topicSel) {
      topicSel.addEventListener('change', (e) => {
        this.filterTopic = e.target.value;
        this.applyFilters();
      });
    }

    const typeSel = document.getElementById('type-select');
    if (typeSel) {
      typeSel.addEventListener('change', (e) => {
        this.filterType = e.target.value;
        this.applyFilters();
      });
    }

    // Search input
    const searchInput = document.getElementById('search-input');
    if (searchInput) {
      searchInput.addEventListener('input', (e) => {
        this.searchQuery = e.target.value;
        this.applyFilters();
      });
    }

    // Jump input
    const jumpBtn = document.getElementById('btn-jump');
    if (jumpBtn) {
      jumpBtn.addEventListener('click', () => {
        const val = parseInt(document.getElementById('jump-input').value);
        if (!isNaN(val)) this.jumpToQuestion(val);
      });
    }

    // Prev / Next buttons
    const prevBtn = document.getElementById('btn-prev');
    if (prevBtn) prevBtn.addEventListener('click', () => this.prevQuestion());

    const nextBtn = document.getElementById('btn-next');
    if (nextBtn) nextBtn.addEventListener('click', () => this.nextQuestion());

    // Keyboard navigation (Desktop)
    window.addEventListener('keydown', (e) => {
      if (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA') return;
      if (e.key === 'ArrowRight') this.nextQuestion();
      if (e.key === 'ArrowLeft') this.prevQuestion();
      if (e.key === ' ') {
        e.preventDefault();
        this.toggleRevealAnswer();
      }
    });
  }
}

document.addEventListener('DOMContentLoaded', () => {
  window.mbApp = new MB500App();
  window.mbApp.init();
});
