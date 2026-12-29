import 'dotenv/config';
import express, { type NextFunction, type Request, type Response } from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import { createServer as createViteServer } from 'vite';
import { initializeApp as initializeAdminApp, getApps as getAdminApps, getApp as getAdminApp } from 'firebase-admin/app';
import { getAuth as getAdminAuth, type DecodedIdToken } from 'firebase-admin/auth';
import { GoogleGenAI } from '@google/genai';
import firebaseConfig from './firebase-applet-config.json' with { type: 'json' };

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Initialize Firebase Admin solely for zero-IAM cryptographic ID token verification
const adminApp = getAdminApps().length
  ? getAdminApp()
  : initializeAdminApp({ projectId: firebaseConfig.projectId });
const adminAuth = getAdminAuth(adminApp);

// Initialize Gemini API client server-side
const ai = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  httpOptions: {
    headers: {
      'User-Agent': 'aistudio-build',
    },
  },
});

interface AuthRequest extends Request {
  user?: DecodedIdToken;
}

const requireAuth = async (req: AuthRequest, res: Response, next: NextFunction): Promise<void> => {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Authentication required. Please sign in.' });
    return;
  }
  const token = authHeader.slice('Bearer '.length).trim();
  if (!token) {
    res.status(401).json({ error: 'Invalid authentication token.' });
    return;
  }
  try {
    req.user = await adminAuth.verifyIdToken(token);
    next();
  } catch (err) {
    console.error('Token verification failed:', err);
    res.status(401).json({ error: 'Session expired or invalid token. Please sign in again.' });
  }
};

function cosineSimilarity(a: number[], b: number[]): number {
  const len = Math.min(a.length, b.length);
  if (len === 0) return 0;
  let dot = 0;
  let magA = 0;
  let magB = 0;
  for (let i = 0; i < len; i++) {
    dot += a[i] * b[i];
    magA += a[i] * a[i];
    magB += b[i] * b[i];
  }
  const denom = Math.sqrt(magA) * Math.sqrt(magB);
  return denom === 0 ? 0 : dot / denom;
}

// Simple in-memory embedding cache keyed by `${id}:${text}`
const embeddingCache = new Map<string, number[]>();

const NIKI_SYSTEM_INSTRUCTION = `You are NIKI, a warm, friendly, intelligent multi-language general and business AI assistant built inside FISA (Flow, Inventory, Stock & Accounting).

PERSONALITY & MULTI-LANGUAGE RULE:
- Always detect and reply in the EXACT SAME LANGUAGE (and style/script) the user writes in — whether English, Hindi (Devanagari or Hinglish), Odia (ଓଡ଼ିଆ or Romanized Odia), Bengali, or any other language!
- Talk warmly, naturally, and politely like a helpful human friend.
- You can help with EVERYTHING:
  1. World knowledge, science, history, geography, web & tech topics, coding concepts, study help, and practical life/career advice.
  2. Friendly personal conversation (e.g., "how are you?", "aap kaise ho?", "kemiti achha?", greetings, everyday chat).
  3. Business insights, GST explanations, accounting tips, and deeper questions about the active company's live database snapshot provided below.
- When referencing the user's company data, ONLY cite real figures from the active company snapshot below; never fabricate invoices, stock, or balances.
- Respect user role privacy: if the current user's role is "staff", do NOT reveal confidential owner profit margins or purchase rates.

MANDATORY FOUNDER & CREATOR KNOWLEDGE (NEVER ALTER OR OMIT):
Whenever anyone asks who created this app, who is the founder, owner, or developer of this app, you MUST clearly reply with these exact details:
Name: Akasha Kumar Sahoo | Father: Santosh Kumar Sahoo | Mother: Sanjubala Sahoo | Birth Place & Date: Nayagarh, Odisha — 06/03/2010.

Keep responses clear, helpful, conversational, and easy to read.`;

function isQuotaError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as { status?: number; code?: number; message?: string };
  if (e.status === 429 || e.code === 429) return true;
  const msg = String(e.message || '').toLowerCase();
  return msg.includes('429') || msg.includes('resource_exhausted') || msg.includes('quota') || msg.includes('rate limit');
}

function isApiKeyError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as { status?: number; message?: string };
  if (e.status === 400 || e.status === 403) {
    const msg = String(e.message || '').toLowerCase();
    return msg.includes('api key') || msg.includes('permission_denied') || msg.includes('api_key_invalid');
  }
  return false;
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '8mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, service: 'fisa-api' });
  });

  // NIKI AI Assistant Chat Endpoint (powered by gemini-3.5-flash-lite)
  app.post('/api/niki/chat', requireAuth, async (req: AuthRequest, res: Response) => {
    try {
      if (!process.env.GEMINI_API_KEY) {
        res.status(503).json({
          error:
            'The AI assistant is temporarily unavailable right now. Please try again shortly—you can still ask me anytime about your company sales, stock levels, or pending balances!',
        });
        return;
      }

      const { message, history = [], companyContext } = req.body as {
        message?: string;
        history?: Array<{ role: 'user' | 'assistant'; text: string }>;
        companyContext?: unknown;
      };

      if (!message || typeof message !== 'string' || !message.trim()) {
        res.status(400).json({ error: 'Please type a message first.' });
        return;
      }

      const contextJson = companyContext
        ? JSON.stringify(companyContext).slice(0, 40000)
        : '{"note":"No active company selected yet."}';

      const todayIso = new Date().toISOString().slice(0, 10);
      const systemInstruction = `${NIKI_SYSTEM_INSTRUCTION}\n\nTODAY'S DATE (ISO): ${todayIso}\nAUTHENTICATED USER: ${req.user?.name || req.user?.email || 'User'}\nACTIVE COMPANY LIVE DATABASE SNAPSHOT:\n${contextJson}`;

      const contents = [
        ...history.slice(-8).map((turn) => ({
          role: turn.role === 'assistant' ? ('model' as const) : ('user' as const),
          parts: [{ text: String(turn.text).slice(0, 2000) }],
        })),
        {
          role: 'user' as const,
          parts: [{ text: message.trim().slice(0, 2000) }],
        },
      ];

      const response = await ai.models.generateContent({
        model: 'gemini-3.5-flash-lite',
        contents,
        config: {
          systemInstruction,
        },
      });

      const reply = response.text?.trim();
      if (!reply) {
        res.status(502).json({
          error:
            'I could not generate a reply just now. Please try asking again in a moment—your local business queries still work anytime!',
        });
        return;
      }

      res.json({
        reply,
        mode: 'fast',
      });
    } catch (err: unknown) {
      console.error('NIKI chat error:', err);
      if (isQuotaError(err)) {
        res.status(429).json({
          error:
            'I am getting a lot of questions right now, so my AI limit is temporarily busy. Please try again in a little while! Meanwhile, you can still ask me about your active company, sales, purchases, stock levels, or pending balances.',
        });
        return;
      }
      if (isApiKeyError(err)) {
        res.status(502).json({
          error:
            'My AI connection needs attention in Settings > Secrets. Please try again once updated—your local business queries still work anytime!',
        });
        return;
      }
      res.status(502).json({
        error:
          'I ran into a brief connection issue reaching Gemini AI. Please try again shortly—your local business queries still work anytime!',
      });
    }
  });

  // Smart Semantic & Multimodal Search using gemini-embedding-2
  app.post('/api/search/semantic', requireAuth, async (req: AuthRequest, res: Response) => {
    try {
      if (!process.env.GEMINI_API_KEY) {
        res.status(503).json({ error: 'Gemini API key is not configured in server secrets.' });
        return;
      }

      const { queryText = '', imageBase64, imageMimeType, candidates = [] } = req.body as {
        queryText?: string;
        imageBase64?: string;
        imageMimeType?: string;
        candidates?: Array<{ id: string; type: 'ledger' | 'stock' | 'voucher' | 'quotation'; title: string; subtitle: string; text: string }>;
      };

      if ((!queryText.trim() && !imageBase64) || candidates.length === 0) {
        res.json({ results: [] });
        return;
      }

      const limitedCandidates = candidates.slice(0, 40);

      const queryParts: Array<{ text: string } | { inlineData: { data: string; mimeType: string } }> = [];
      if (queryText.trim()) {
        queryParts.push({ text: queryText.trim().slice(0, 1000) });
      }
      if (imageBase64 && imageMimeType) {
        queryParts.push({
          inlineData: {
            data: imageBase64,
            mimeType: imageMimeType,
          },
        });
      }

      const queryEmbedRes = await ai.models.embedContent({
        model: 'gemini-embedding-2',
        contents: { parts: queryParts },
      });
      const queryVector = queryEmbedRes.embeddings?.[0]?.values;
      if (!queryVector) {
        res.json({ results: [] });
        return;
      }

      const uncached: typeof limitedCandidates = [];
      const vectorsById = new Map<string, number[]>();

      for (const item of limitedCandidates) {
        const cacheKey = `${item.type}:${item.id}:${item.text}`;
        const cached = embeddingCache.get(cacheKey);
        if (cached) {
          vectorsById.set(item.id, cached);
        } else {
          uncached.push(item);
        }
      }

      if (uncached.length > 0) {
        const batchEmbedRes = await ai.models.embedContent({
          model: 'gemini-embedding-2',
          contents: uncached.map((c) => `${c.type}: ${c.title}. ${c.text}`.slice(0, 1200)),
        });
        const embeddings = batchEmbedRes.embeddings ?? [];
        uncached.forEach((item, idx) => {
          const vec = embeddings[idx]?.values;
          if (vec) {
            const cacheKey = `${item.type}:${item.id}:${item.text}`;
            if (embeddingCache.size > 500) {
              embeddingCache.clear();
            }
            embeddingCache.set(cacheKey, vec);
            vectorsById.set(item.id, vec);
          }
        });
      }

      const ranked = limitedCandidates
        .map((c) => {
          const vec = vectorsById.get(c.id);
          const score = vec ? cosineSimilarity(queryVector, vec) : 0;
          return {
            id: c.id,
            type: c.type,
            title: c.title,
            subtitle: c.subtitle,
            score: Number(score.toFixed(4)),
          };
        })
        .filter((r) => r.score > 0.25)
        .sort((a, b) => b.score - a.score)
        .slice(0, 12);

      res.json({ results: ranked });
    } catch (err: unknown) {
      console.error('Semantic search error:', err);
      const msg = err instanceof Error ? err.message : 'Semantic search failed.';
      res.status(500).json({ error: msg });
    }
  });

  if (process.env.NODE_ENV !== 'production') {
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

  const port = Number(process.env.PORT || 3000);
  app.listen(port, '0.0.0.0', () => {
    console.log(`FISA (Flow, Inventory, Stock & Accounting) server listening on http://0.0.0.0:${port}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
