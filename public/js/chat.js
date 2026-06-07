/**
 * AI-консультант Лемана ПРО — Архангельск
 * Frontend chat logic
 */

(function() {
  'use strict';

  // ============ State ============
  const state = {
    sessionId: generateSessionId(),
    messages: [],
    isLoading: false,
    selectedCategory: null,
    selectedProducts: new Set(),
    conversationFlow: null
  };

  // ============ DOM Elements ============
  const chatMessages = document.getElementById('chatMessages');
  const messageInput = document.getElementById('messageInput');
  const sendBtn = document.getElementById('sendBtn');
  const typingIndicator = document.getElementById('typingIndicator');
  const uiElements = document.getElementById('uiElements');
  const resetBtn = document.getElementById('resetBtn');
  const leadFormModal = document.getElementById('leadFormModal');
  const modalClose = document.getElementById('modalClose');
  const leadForm = document.getElementById('leadForm');
  const modalTitle = document.getElementById('modalTitle');
  const modalDescription = document.getElementById('modalDescription');

  // ============ Initialization ============
  async function init() {
    // Load conversation flow
    try {
      const res = await fetch('/api/conversation-flow');
      state.conversationFlow = await res.json();
    } catch (e) {
      console.warn('Failed to load conversation flow, using defaults');
    }

    // Set up event listeners
    sendBtn.addEventListener('click', handleSend);
    messageInput.addEventListener('keydown', handleKeyDown);
    messageInput.addEventListener('input', autoResize);
    resetBtn.addEventListener('click', handleReset);
    modalClose.addEventListener('click', closeModal);
    leadForm.addEventListener('submit', handleLeadSubmit);

    // Close modal on overlay click
    leadFormModal.addEventListener('click', (e) => {
      if (e.target === leadFormModal) closeModal();
    });

    // Show welcome + trigger initial greeting
    showWelcome();
    await sendInitialGreeting();
  }

  // ============ Message Handling ============
  async function handleSend() {
    const text = messageInput.value.trim();
    if (!text || state.isLoading) return;

    messageInput.value = '';
    autoResize();
    clearUIElements();

    addMessage('user', text);
    await sendMessageToAPI(text);
  }

  function handleKeyDown(e) {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleSend();
    }
  }

  async function sendInitialGreeting() {
    state.isLoading = true;
    showTyping();

    try {
      const res = await fetch('/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          message: '__init__',
          session_id: state.sessionId
        })
      });

      const data = await res.json();
      hideTyping();
      addMessage('ai', data.response);

      // Show category cards after initial greeting
      if (data.ui_elements) {
        renderUIElements(data.ui_elements);
      } else {
        showCategoryCards();
      }
    } catch (err) {
      hideTyping();
      addMessage('ai', getFallbackGreeting());
      showCategoryCards();
    }

    state.isLoading = false;
  }

  async function sendMessageToAPI(text) {
    state.isLoading = true;
    showTyping();
    sendBtn.disabled = true;

    try {
      const res = await fetch('/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          message: text,
          session_id: state.sessionId
        })
      });

      const data = await res.json();

      hideTyping();

      if (data.error) {
        addMessage('ai', 'Извините, произошла ошибка. Попробуйте ещё раз или свяжитесь с нами по телефону +7 (8182) 63-00-09.');
      } else {
        addMessage('ai', data.response);
        if (data.ui_elements) {
          renderUIElements(data.ui_elements);
        }
      }
    } catch (err) {
      hideTyping();
      addMessage('ai', 'Извините, не удалось связаться с сервером. Проверьте подключение и попробуйте снова.');
    }

    state.isLoading = false;
    sendBtn.disabled = false;
  }

  async function selectCategory(categoryId) {
    if (state.isLoading) return;
    state.selectedCategory = categoryId;

    const categories = state.conversationFlow?.ai_sales_assistant?.conversation_flow?.[0]?.options || [];
    const cat = categories.find(c => c.id === categoryId);
    if (cat) {
      addMessage('user', `Выбрал: ${cat.label}`);
    }

    clearUIElements();
    state.isLoading = true;
    showTyping();
    sendBtn.disabled = true;

    try {
      const res = await fetch('/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          selected_category: categoryId,
          session_id: state.sessionId
        })
      });

      const data = await res.json();
      hideTyping();
      addMessage('ai', data.response);

      if (data.ui_elements) {
        renderUIElements(data.ui_elements);
      } else {
        showProductCards(categoryId);
      }
    } catch (err) {
      hideTyping();
      addMessage('ai', 'Отлично! Давайте подберём товары для вас. Расскажите, что именно вас интересует в этой категории?');
      showProductCards(categoryId);
    }

    state.isLoading = false;
    sendBtn.disabled = false;
  }

  // ============ Product Selection ============
  function toggleProduct(productId) {
    if (state.selectedProducts.has(productId)) {
      state.selectedProducts.delete(productId);
    } else {
      state.selectedProducts.add(productId);
    }
    // Update visual state
    document.querySelectorAll('.product-card').forEach(card => {
      const id = card.dataset.productId;
      card.classList.toggle('selected', state.selectedProducts.has(id));
    });
  }

  function confirmProductSelection() {
    if (state.selectedProducts.size === 0) {
      addMessage('ai', 'Пожалуйста, выберите хотя бы один товар, чтобы продолжить расчёт. 🛒');
      return;
    }

    const flowData = state.conversationFlow?.ai_sales_assistant?.conversation_flow?.[1] || {};
    const allProducts = flowData.options || [];
    const selected = allProducts.filter(p => state.selectedProducts.has(p.id));

    addMessage('user', `Добавил к расчёту: ${selected.map(p => p.label).join(', ')}`);
    clearUIElements();

    // Calculate total
    const total = selected.reduce((sum, p) => sum + (p.price || 0), 0);

    // Show lead form modal
    openLeadFormModal(selected, total);
  }

  // ============ Lead Form ============
  function openLeadFormModal(selectedProducts, total) {
    modalTitle.textContent = 'Оформление заявки 📝';
    modalDescription.textContent = `Вы выбрали ${selectedProducts.length} товар(ов). Примерная стоимость: ${total.toLocaleString('ru-RU')} ₽. Оставьте контакты, и менеджер свяжется с вами для подтверждения заказа:`;

    // Store products data for submission
    leadFormModal._selectedProducts = selectedProducts;
    leadFormModal._total = total;
    leadFormModal.style.display = 'flex';
  }

  function closeModal() {
    leadFormModal.style.display = 'none';
  }

  async function handleLeadSubmit(e) {
    e.preventDefault();

    const name = document.getElementById('leadName').value.trim();
    const phone = document.getElementById('leadPhone').value.trim();
    const email = document.getElementById('leadEmail').value.trim();

    if (!name || !phone) return;

    const selectedProducts = leadFormModal._selectedProducts || [];
    const total = leadFormModal._total || 0;

    try {
      const res = await fetch('/api/v1/leads', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name,
          phone,
          email,
          selected_items: JSON.stringify(selectedProducts),
          source: 'ai_chatbot_arkhangelsk',
          session_id: state.sessionId
        })
      });

      const data = await res.json();
      closeModal();

      if (data.success) {
        addMessage('ai', `✅ Заявка принята! Спасибо, ${name}! Менеджер свяжется с вами в ближайшее время по телефону ${phone}.\n\nЕсли у вас остались вопросы — я готов ответить! Спрашивайте о наличии, доставке, гарантиях или характеристиках товаров.`);
      } else {
        addMessage('ai', 'Произошла ошибка при отправке заявки. Пожалуйста, позвоните нам: +7 (8182) 63-00-09');
      }
    } catch (err) {
      closeModal();
      addMessage('ai', 'Не удалось отправить заявку. Позвоните нам: +7 (8182) 63-00-09 или попробуйте позже.');
    }

    // Reset form
    leadForm.reset();
  }

  // ============ UI Rendering ============
  function showWelcome() {
    const welcome = document.createElement('div');
    welcome.className = 'welcome-message';
    welcome.innerHTML = `
      <div class="welcome-emoji">🏡</div>
      <div class="welcome-title">Лемана ПРО — Архангельск</div>
      <div class="welcome-subtitle">AI-консультант поможет подобрать товары для дома, дачи и ремонта</div>
    `;
    chatMessages.appendChild(welcome);
  }

  function showCategoryCards() {
    const flowData = state.conversationFlow?.ai_sales_assistant?.conversation_flow?.[0];
    if (!flowData) return;

    const container = document.createElement('div');
    container.className = 'category-cards';

    // Emoji icons for categories
    const icons = {
      cat_garden: '🌱',
      cat_building: '🧱',
      cat_doors: '🚪',
      cat_kitchens: '🍳',
      cat_repair: '🎨',
      cat_plumbing: '🚿'
    };

    (flowData.options || []).forEach(opt => {
      const card = document.createElement('div');
      card.className = 'category-card';
      card.innerHTML = `
        <div class="category-card-icon">${icons[opt.id] || '📦'}</div>
        <div class="category-card-title">${opt.label}</div>
        <div class="category-card-desc">${opt.description}</div>
      `;
      card.addEventListener('click', () => selectCategory(opt.id));
      container.appendChild(card);
    });

    // Add as a message
    const msgDiv = document.createElement('div');
    msgDiv.className = 'message ai';
    const wrapper = document.createElement('div');
    wrapper.className = 'message-content';
    wrapper.style.maxWidth = '100%';
    wrapper.innerHTML = `<strong>${flowData.title}</strong><br>${flowData.question}`;
    wrapper.appendChild(container);
    msgDiv.appendChild(createAvatar('ai'));
    msgDiv.appendChild(wrapper);
    chatMessages.appendChild(msgDiv);
    scrollToBottom();
  }

  function showProductCards(categoryId) {
    const flowData = state.conversationFlow?.ai_sales_assistant?.conversation_flow?.[1];
    if (!flowData) return;

    const categories = state.conversationFlow?.ai_sales_assistant?.conversation_flow?.[0]?.options || [];
    const cat = categories.find(c => c.id === categoryId);
    const catLabel = cat ? cat.label : categoryId;

    // Product icons
    const icons = {
      prod_001: '🏡', prod_002: '🔧', prod_003: '💧',
      prod_004: '🌱', prod_005: '🌿', prod_006: '🪑'
    };

    const container = document.createElement('div');
    container.className = 'product-cards';

    (flowData.options || []).forEach(opt => {
      const card = document.createElement('div');
      card.className = 'product-card';
      card.dataset.productId = opt.id;

      const availText = opt.availability === 'in_stock' ? '✅ В наличии' : '⏳ Под заказ';
      const priceStr = (opt.price || 0).toLocaleString('ru-RU') + ' ₽';

      card.innerHTML = `
        <div class="product-card-image">${icons[opt.id] || '📦'}</div>
        <div class="product-card-info">
          <div class="product-card-name">${opt.label}</div>
          <div class="product-card-price">${priceStr}</div>
          <div class="product-card-availability">${availText}</div>
        </div>
      `;
      card.addEventListener('click', () => toggleProduct(opt.id));
      container.appendChild(card);
    });

    // Action buttons
    const actions = document.createElement('div');
    actions.className = 'product-actions';
    actions.innerHTML = `
      <button class="product-action-btn secondary" id="viewDetailsBtn">Подробнее о товаре</button>
      <button class="product-action-btn primary" id="addSelectionBtn">Добавить к расчёту</button>
    `;

    const msgDiv = document.createElement('div');
    msgDiv.className = 'message ai';
    const wrapper = document.createElement('div');
    wrapper.className = 'message-content';
    wrapper.style.maxWidth = '100%';

    const question = flowData.question.replace('{selected_category_label}', catLabel);
    wrapper.innerHTML = `<strong>${flowData.title}</strong><br>${question}`;
    wrapper.appendChild(container);
    wrapper.appendChild(actions);
    msgDiv.appendChild(createAvatar('ai'));
    msgDiv.appendChild(wrapper);
    chatMessages.appendChild(msgDiv);

    // Bind action buttons
    document.getElementById('addSelectionBtn').addEventListener('click', confirmProductSelection);
    document.getElementById('viewDetailsBtn').addEventListener('click', () => {
      if (state.selectedProducts.size > 0) {
        const flowData2 = state.conversationFlow?.ai_sales_assistant?.conversation_flow?.[1];
        const selected = (flowData2?.options || []).filter(p => state.selectedProducts.has(p.id));
        const names = selected.map(p => p.label).join(', ');
        addMessage('user', `Подробнее: ${names}`);
        sendMessageToAPI(`Расскажи подробнее о товарах: ${names}`);
      } else {
        addMessage('ai', 'Пожалуйста, выберите товар(ы), нажав на них, и затем нажмите «Подробнее о товаре». 🛒');
      }
    });

    scrollToBottom();
  }

  function renderUIElements(uiElements) {
    if (!uiElements) return;

    switch (uiElements.type) {
      case 'category_cards':
        showCategoryCards();
        break;
      case 'product_cards':
        showProductCards(state.selectedCategory);
        break;
      case 'lead_form':
        openLeadFormModal(uiElements.selected_products || [], uiElements.estimated_total || 0);
        break;
    }
  }

  function clearUIElements() {
    uiElements.innerHTML = '';
  }

  // ============ Message Display ============
  function addMessage(role, text) {
    const msgDiv = document.createElement('div');
    msgDiv.className = `message ${role}`;

    const avatar = createAvatar(role);
    const content = document.createElement('div');
    content.className = 'message-content';

    // Parse simple markdown: bold, lists, links
    content.innerHTML = parseMarkdown(text);

    const timeDiv = document.createElement('div');
    timeDiv.className = 'message-time';
    timeDiv.textContent = getCurrentTime();

    content.appendChild(timeDiv);
    msgDiv.appendChild(avatar);
    msgDiv.appendChild(content);
    chatMessages.appendChild(msgDiv);

    scrollToBottom();
    state.messages.push({ role, text });
  }

  function createAvatar(role) {
    const avatar = document.createElement('div');
    avatar.className = 'message-avatar';
    avatar.textContent = role === 'ai' ? '🤖' : '👤';
    return avatar;
  }

  function parseMarkdown(text) {
    if (!text) return '';
    let html = text
      // Escape HTML
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      // Bold: **text**
      .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
      // Links: [text](url)
      .replace(/\[(.+?)\]\((.+?)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>')
      // Unordered lists: lines starting with -
      .replace(/^- (.+)$/gm, '<li>$1</li>')
      // Bullet lists: lines starting with •
      .replace(/^• (.+)$/gm, '<li>$1</li>')
      // Numbered lists: 1. text
      .replace(/^\d+\. (.+)$/gm, '<li>$1</li>')
      // Line breaks
      .replace(/\n/g, '<br>');

    // Wrap consecutive <li> in <ul>
    html = html.replace(/((?:<li>.*?<\/li><br>?)+)/g, (match) => {
      return '<ul>' + match.replace(/<br>/g, '') + '</ul>';
    });

    return html;
  }

  // ============ Helpers ============
  function showTyping() {
    typingIndicator.style.display = 'flex';
    scrollToBottom();
  }

  function hideTyping() {
    typingIndicator.style.display = 'none';
  }

  function scrollToBottom() {
    requestAnimationFrame(() => {
      chatMessages.scrollTop = chatMessages.scrollHeight;
    });
  }

  function autoResize() {
    messageInput.style.height = 'auto';
    messageInput.style.height = Math.min(messageInput.scrollHeight, 100) + 'px';
  }

  function getCurrentTime() {
    return new Date().toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });
  }

  function generateSessionId() {
    return 'session_' + Date.now().toString(36) + '_' + Math.random().toString(36).substr(2, 6);
  }

  function handleReset() {
    // Clear session
    state.sessionId = generateSessionId();
    state.messages = [];
    state.selectedCategory = null;
    state.selectedProducts = new Set();
    state.isLoading = false;

    // Clear UI
    chatMessages.innerHTML = '';
    clearUIElements();
    closeModal();

    // Restart
    showWelcome();
    sendInitialGreeting();
  }

  function getFallbackGreeting() {
    return 'Здравствуйте! Я ваш персональный AI-консультант Лемана ПРО Архангельск. 🏡\n\nПомогу подобрать товары для дома, дачи и ремонта. Выберите интересующий раздел или задайте вопрос!';
  }

  // ============ Quick Chips ============
  function showQuickChips() {
    const chips = [
      '🏠 Ремонт квартиры',
      '🌱 Товары для дачи',
      '🚿 Сантехника',
      '🎨 Краски и обои',
      '📦 Доставка',
      '🔄 Возврат товара'
    ];

    const container = document.createElement('div');
    container.className = 'quick-chips';
    chips.forEach(text => {
      const chip = document.createElement('button');
      chip.className = 'quick-chip';
      chip.textContent = text;
      chip.addEventListener('click', () => {
        const cleanText = text.replace(/^[^\s]+\s/, '');
        messageInput.value = cleanText;
        handleSend();
      });
      container.appendChild(chip);
    });

    chatMessages.appendChild(container);
    scrollToBottom();
  }

  // ============ Phone mask for lead form ============
  document.getElementById('leadPhone')?.addEventListener('input', function(e) {
    let value = e.target.value.replace(/\D/g, '');
    if (value.length > 0) {
      if (value[0] === '8' || value[0] === '7') {
        value = '7' + value.slice(1);
      }
      let formatted = '+7';
      if (value.length > 1) formatted += ' (' + value.slice(1, 4);
      if (value.length > 4) formatted += ') ' + value.slice(4, 7);
      if (value.length > 7) formatted += '-' + value.slice(7, 9);
      if (value.length > 9) formatted += '-' + value.slice(9, 11);
      e.target.value = formatted;
    }
  });

  // ============ Start ============
  init();

})();