export async function generateGeminiText(prompt, {
  apiKey = process.env.GEMINI_API_KEY,
  model = process.env.GEMINI_MODEL,
  fetchImpl = globalThis.fetch,
  timeoutMs = 2500,
} = {}) {
  if (!apiKey || !model) throw new Error('Gemini API key and model are required');
  if (typeof fetchImpl !== 'function') throw new Error('Fetch is unavailable');

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetchImpl(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      signal: controller.signal,
      body: JSON.stringify({
        contents: [{ role: 'user', parts: [{ text: prompt }] }],
        generationConfig: { temperature: 0.2 },
      }),
    });
    if (!response.ok) throw new Error(`Gemini returned HTTP ${response.status}`);
    const payload = await response.json();
    const generated = payload.candidates?.[0]?.content?.parts?.map((part) => part.text || '').join('').trim();
    if (!generated) throw new Error('Gemini returned no text');
    return generated;
  } catch (error) {
    if (error.name === 'AbortError') throw new Error('Gemini request timed out');
    throw error;
  } finally {
    clearTimeout(timeout);
  }
}
