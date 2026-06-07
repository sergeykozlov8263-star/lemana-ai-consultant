require('dotenv').config();
const express = require('express');
const cors = require('cors');
const path = require('path');
const fs = require('fs');

const app = express();
const PORT = process.env.PORT || 3000;

// Middleware
app.use(cors());
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

// Load data files
const conversationFlow = JSON.parse(fs.readFileSync(path.join(__dirname, 'data', 'conversation_flow.json'), 'utf-8'));
const knowledgeBase = JSON.parse(fs.readFileSync(path.join(__dirname, 'data', 'knowledge_base.json'), 'utf-8'));
const systemPromptTemplate = fs.readFileSync(path.join(__dirname, 'prompts', 'system_prompt.txt'), 'utf-8');

// Build system prompt with knowledge base injected
function buildSystemPrompt() {
  const kbStr = JSON.stringify(knowledgeBase, null, 2);
  return systemPromptTemplate.replace('{knowledge_base}', kbStr);
}

// ============ Fallback responses when LLM is unavailable ============
const FALLBACK_RESPONSES = {
  greeting: `Здравствуйте! Я ваш персональный AI-консультант Лемана ПРО Архангельск. 🏡\n\nПомогу подобрать товары для дома, дачи и ремонта. Выберите интересующий раздел ниже или задайте вопрос!`,

  category_selected: (catLabel) => `Отлично, вы выбрали раздел «**${catLabel}**»! 🎯\n\nЧтобы подобрать лучшие варианты, уточните:\n1. **Какая у вас задача?** (ремонт, обустройство, сезонные работы)\n2. **Какой бюджет?** (ориентировочно)\n3. **Какой масштаб?** (комната, квартира, участок)\n\nА пока посмотрите популярные товары в этом разделе ниже 👇`,

  general: (userMsg) => `Спасибо за ваш вопрос! К сожалению, AI-сервис временно недоступен.\n\nВы можете:\n- Посмотреть ассортимент на сайте: https://arkhangelsk.lemanapro.ru/\n- Позвонить нам: +7 (8182) 63-00-09\n- Задать вопрос позже, когда сервис восстановится\n\nМы работаем ежедневно с 8:00 до 21:00. Извините за неудобства! 🙏`
};

// In-memory session store (prototype — use Redis/DB for production)
const sessions = new Map();

function getSession(sessionId) {
  if (!sessions.has(sessionId)) {
    sessions.set(sessionId, {
      messages: [],
      stage: 'greeting',
      questionsAsked: 0,
      answersCollected: [],
      selectedCategory: null,
      selectedProducts: [],
      createdAt: Date.now()
    });
  }
  return sessions.get(sessionId);
}

// ============ LLM Integration ============

async function callOllama(messages) {
  const baseUrl = process.env.OLLAMA_BASE_URL || 'http://localhost:11434';
  const model = process.env.OLLAMA_MODEL || 'minimax-m3:cloud';

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 30000);

  try {
    const response = await fetch(`${baseUrl}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model,
        messages,
        stream: false,
        options: {
          temperature: 0.7,
          num_predict: 1024
        }
      }),
      signal: controller.signal
    });

    clearTimeout(timeout);

    if (!response.ok) {
      const errText = await response.text();
      throw new Error(`Ollama API error: ${response.status} - ${errText}`);
    }

    const data = await response.json();
    return data.message?.content || '';
  } finally {
    clearTimeout(timeout);
  }
}

async function callOpenAI(messages) {
  const apiKey = process.env.OPENAI_API_KEY;
  const baseUrl = process.env.OPENAI_BASE_URL || 'https://api.openai.com/v1';
  const model = process.env.OPENAI_MODEL || 'gpt-4o';

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 30000);

  try {
    const response = await fetch(`${baseUrl}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${apiKey}`
      },
      body: JSON.stringify({
        model,
        messages,
        temperature: 0.7,
        max_tokens: 1024
      }),
      signal: controller.signal
    });

    clearTimeout(timeout);

    if (!response.ok) {
      const errText = await response.text();
      throw new Error(`OpenAI API error: ${response.status} - ${errText}`);
    }

    const data = await response.json();
    return data.choices?.[0]?.message?.content || '';
  } finally {
    clearTimeout(timeout);
  }
}

async function getLLMResponse(messages) {
  const provider = (process.env.LLM_PROVIDER || 'ollama').toLowerCase();

  if (provider === 'openai') {
    return callOpenAI(messages);
  }
  return callOllama(messages);
}

// Check if LLM is available
async function isLLMAvailable() {
  const provider = (process.env.LLM_PROVIDER || 'ollama').toLowerCase();
  if (provider === 'ollama') {
    try {
      const res = await fetch(`${process.env.OLLAMA_BASE_URL || 'http://localhost:11434'}/api/tags`, {
        signal: AbortSignal.timeout(3000)
      });
      return res.ok;
    } catch {
      return false;
    }
  }
  return true; // Assume OpenAI is available if configured
}

// ============ API Routes ============

// Health check
app.get('/api/health', async (req, res) => {
  const llmOk = await isLLMAvailable();
  res.json({
    status: 'ok',
    llm_available: llmOk,
    llm_provider: process.env.LLM_PROVIDER || 'ollama',
    llm_model: process.env.OLLAMA_MODEL || 'minimax-m3:cloud'
  });
});

// Get conversation flow (for frontend rendering)
app.get('/api/conversation-flow', (req, res) => {
  res.json(conversationFlow);
});

// Get knowledge base
app.get('/api/knowledge-base', (req, res) => {
  res.json(knowledgeBase);
});

// Get products by category
app.get('/api/products', (req, res) => {
  const flowData = conversationFlow.ai_sales_assistant.conversation_flow;
  const productStep = flowData.find(s => s.step_id === 'step_2_products');
  if (productStep) {
    res.json({ products: productStep.options, actions: productStep.actions });
  } else {
    res.json({ products: [], actions: [] });
  }
});

// Main chat endpoint
app.post('/api/chat', async (req, res) => {
  try {
    const { message, session_id, selected_category, selected_products } = req.body;

    if (!message && !selected_category && !selected_products) {
      return res.status(400).json({ error: 'Необходимо передать сообщение или выбор' });
    }

    const sessionId = session_id || 'default';
    const session = getSession(sessionId);

    // Handle category selection from UI cards
    if (selected_category) {
      session.selectedCategory = selected_category;
      const categories = conversationFlow.ai_sales_assistant.conversation_flow[0].options;
      const cat = categories.find(c => c.id === selected_category);
      if (cat) {
        session.answersCollected.push({ question: 'Категория товаров', answer: cat.label });
      }
    }

    // Handle product selection from UI cards
    if (selected_products && Array.isArray(selected_products)) {
      session.selectedProducts = selected_products;
    }

    // Build context-aware user message
    let contextMessage = message || '';
    if (selected_category && !message) {
      const categories = conversationFlow.ai_sales_assistant.conversation_flow[0].options;
      const cat = categories.find(c => c.id === selected_category);
      contextMessage = `[Пользователь выбрал категорию: ${cat?.label || selected_category}]`;
    }

    // Handle initial greeting
    if (contextMessage === '__init__') {
      contextMessage = 'Здравствуйте!';
      session.stage = 'greeting';
    }

    // Add to session history
    if (contextMessage !== '__init__') {
      session.messages.push({ role: 'user', content: contextMessage });
    }

    // Try LLM, fallback to predefined responses
    let aiResponse;
    try {
      const systemPrompt = buildSystemPrompt();
      const llmMessages = [
        { role: 'system', content: systemPrompt },
        ...session.messages.slice(-20)
      ];

      aiResponse = await getLLMResponse(llmMessages);
    } catch (llmError) {
      console.warn('LLM unavailable, using fallback:', llmError.message);

      // Use fallback responses
      if (session.stage === 'greeting' || contextMessage === 'Здравствуйте!') {
        aiResponse = FALLBACK_RESPONSES.greeting;
      } else if (selected_category) {
        const categories = conversationFlow.ai_sales_assistant.conversation_flow[0].options;
        const cat = categories.find(c => c.id === selected_category);
        aiResponse = FALLBACK_RESPONSES.category_selected(cat?.label || selected_category);
      } else {
        aiResponse = FALLBACK_RESPONSES.general(contextMessage);
      }
    }

    // Store AI response in session
    session.messages.push({ role: 'assistant', content: aiResponse });

    // Determine what UI elements to show
    let uiElements = null;

    // After greeting, show category cards
    if (session.stage === 'greeting') {
      session.stage = 'questioning';
      uiElements = {
        type: 'category_cards',
        data: conversationFlow.ai_sales_assistant.conversation_flow[0]
      };
    }

    // After category selection, show product cards
    if (selected_category && session.stage === 'questioning') {
      const productStep = conversationFlow.ai_sales_assistant.conversation_flow[1];
      uiElements = {
        type: 'product_cards',
        data: productStep
      };
    }

    // When products are selected, show lead form
    if (selected_products && selected_products.length > 0 && !message) {
      const formStep = conversationFlow.ai_sales_assistant.conversation_flow[2];
      const total = selected_products.reduce((sum, p) => sum + (p.price || 0), 0);
      const formQuestion = formStep.question
        .replace('{selected_items_count}', String(selected_products.length))
        .replace('{estimated_total}', total.toLocaleString('ru-RU'));
      uiElements = {
        type: 'lead_form',
        data: { ...formStep, question: formQuestion },
        selected_products: selected_products,
        estimated_total: total
      };
      session.stage = 'presentation';
    }

    res.json({
      response: aiResponse,
      session_id: sessionId,
      stage: session.stage,
      ui_elements: uiElements
    });

  } catch (error) {
    console.error('Chat API error:', error);
    res.status(500).json({
      error: 'Произошла ошибка при обработке сообщения',
      details: process.env.NODE_ENV === 'development' ? error.message : undefined
    });
  }
});

// Lead form submission
app.post('/api/v1/leads', (req, res) => {
  try {
    const { name, phone, email, selected_items, source } = req.body;

    if (!name || !phone) {
      return res.status(400).json({ error: 'Имя и телефон обязательны' });
    }

    const lead = {
      id: Date.now().toString(),
      name,
      phone,
      email: email || '',
      selected_items: selected_items || [],
      source: source || 'ai_chatbot_arkhangelsk',
      created_at: new Date().toISOString(),
      status: 'new'
    };

    console.log('📋 New lead received:', JSON.stringify(lead, null, 2));

    const sessionId = req.body.session_id || 'default';
    if (sessions.has(sessionId)) {
      sessions.get(sessionId).lead = lead;
      sessions.get(sessionId).stage = 'free_chat';
    }

    res.json({
      success: true,
      message: 'Заявка принята! Менеджер свяжется с вами в ближайшее время.',
      lead_id: lead.id
    });

  } catch (error) {
    console.error('Lead submission error:', error);
    res.status(500).json({ error: 'Ошибка при отправке заявки' });
  }
});

// SPA fallback (Express v5 syntax)
app.get('/{*path}', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

// Start server
app.listen(PORT, () => {
  console.log(`\n🏠 Лемана ПРО AI-консультант запущен!`);
  console.log(`   → http://localhost:${PORT}`);
  console.log(`   → LLM: ${process.env.LLM_PROVIDER || 'ollama'} (${process.env.OLLAMA_MODEL || 'default'})`);
  console.log(`   → Режим: ${process.env.NODE_ENV || 'development'}\n`);
});