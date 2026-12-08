import express from 'express';
import dotenv from 'dotenv';
import path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenAI } from '@google/genai';
import { z } from 'zod';
import { createServer as createViteServer } from 'vite';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const explainRequestSchema = z.object({
  contextType: z.enum(['PROMISE_DATE', 'DISRUPTION_RECOVERY', 'SCHEDULE_SUMMARY']),
  question: z.string().min(1).max(600).optional(),
  structuredData: z.record(z.string(), z.unknown()),
});

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '2mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({
      status: 'ok',
      aiConfigured: Boolean(process.env.GEMINI_API_KEY && process.env.GEMINI_API_KEY !== 'MY_GEMINI_API_KEY'),
      timestamp: new Date().toISOString(),
    });
  });

  // Optional, strictly grounded AI explanation layer (never invents schedules or capacities)
  app.post('/api/ai/explain', async (req, res) => {
    const parsed = explainRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: 'Invalid explanation payload.',
        details: parsed.error.flatten(),
      });
    }

    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
      return res.status(503).json({
        error: 'AI explanation service is not configured. All deterministic PromiseDate and DisruptionOS calculations remain fully operational.',
      });
    }

    try {
      const ai = new GoogleGenAI({
        apiKey,
        httpOptions: {
          headers: {
            'User-Agent': 'aistudio-build',
          },
        },
      });

      const systemInstruction = [
        'You are an industrial manufacturing operations analyst assisting a factory manager using PromiseDate.',
        'You MUST strictly base your explanation ONLY on the validated deterministic scheduling and recovery JSON provided.',
        'Never invent machine capacities, production times, rupee savings, or delivery dates not present in the JSON.',
        'Clearly cite exact order numbers, machine codes, hours, and strategy metrics from the provided data.',
        'Keep the response clear, structured, concise (under 180 words), and practical for a plant manager.',
      ].join(' ');

      const prompt = [
        `Context: ${parsed.data.contextType}`,
        parsed.data.question ? `Manager Question: ${parsed.data.question}` : 'Provide a concise executive explanation of these calculated results and trade-offs.',
        `Validated Calculation Data:\n${JSON.stringify(parsed.data.structuredData, null, 2)}`,
      ].join('\n\n');

      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: prompt,
        config: {
          systemInstruction,
        },
      });

      return res.json({
        explanation: response.text ?? 'Unable to generate explanation from the provided schedule data.',
        groundedInEngineOutput: true,
      });
    } catch (err) {
      console.error('Gemini explanation error:', err);
      return res.status(502).json({
        error: 'Failed to generate AI explanation. Core deterministic scheduling calculations remain unaffected.',
      });
    }
  });

  // Mount Vite middleware in development or static dist/ in production
  const isProd = process.env.NODE_ENV === 'production';
  if (!isProd) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  const port = Number(process.env.PORT) || 3000;
  app.listen(port, '0.0.0.0', () => {
    console.log(`PromiseDate server listening on http://0.0.0.0:${port}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start PromiseDate server:', err);
  process.exit(1);
});
