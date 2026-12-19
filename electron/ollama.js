'use strict';
// electron/ollama.js: Local-first Ollama LLM client (http://127.0.0.1:11434) — zero API keys, zero token cost.

const DEFAULT_BASE_URL = 'http://127.0.0.1:11434';

class OllamaService {
  constructor(baseUrl = DEFAULT_BASE_URL) {
    this.baseUrl = baseUrl;
  }

  async getStatus() {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 1400);
      const res = await fetch(`${this.baseUrl}/api/tags`, { signal: controller.signal });
      clearTimeout(timer);
      if (!res.ok) return { available: false, models: [] };
      const data = await res.json();
      const models = Array.isArray(data?.models) ? data.models.map((m) => m.name).filter(Boolean) : [];
      return { available: true, models };
    } catch {
      return { available: false, models: [] };
    }
  }

  async chat({ messages = [], model = '', systemPrompt = '' } = {}) {
    try {
      const status = await this.getStatus();
      if (!status.available) {
        return {
          ok: false,
          error: 'Ollama is not running on localhost:11434. Start Ollama or switch to Cloud AI.',
        };
      }

      const chosenModel =
        model && status.models.includes(model)
          ? model
          : status.models[0] || 'llama3.2:3b';

      const payloadMessages = [];
      if (systemPrompt) {
        payloadMessages.push({ role: 'system', content: systemPrompt });
      }
      for (const m of messages) {
        if (!m || !m.content) continue;
        payloadMessages.push({
          role: m.role === 'assistant' ? 'assistant' : 'user',
          content: String(m.content),
        });
      }

      const res = await fetch(`${this.baseUrl}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: chosenModel,
          messages: payloadMessages,
          stream: false,
        }),
      });

      if (!res.ok) {
        const errText = await res.text().catch(() => '');
        return { ok: false, error: `Ollama error (${res.status}): ${errText || res.statusText}` };
      }

      const data = await res.json();
      const reply = data?.message?.content?.trim();
      if (!reply) return { ok: false, error: 'Empty response from Ollama.' };

      return { ok: true, reply, model: chosenModel };
    } catch (err) {
      return { ok: false, error: err?.message || 'Ollama request failed.' };
    }
  }
}

module.exports = { OllamaService };
