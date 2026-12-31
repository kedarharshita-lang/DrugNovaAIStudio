
/**
 * Shared Vertex AI client for DrugNova.
 *
 * Uses Google Cloud Application Default Credentials (ADC).
 * No Gemini API key is required.
 */

import { GoogleGenAI } from '@google/genai';
import { config } from '../config.ts';

let cachedClient: GoogleGenAI | null = null;

export function getVertexAIClient(): GoogleGenAI | null {
  // Reuse the existing client if already initialized.
  if (cachedClient) {
    return cachedClient;
  }

  // Vertex AI requires a Google Cloud project ID.
  if (!config.gemini.projectId) {
    return null;
  }

  cachedClient = new GoogleGenAI({
    enterprise: true,
    project: config.gemini.projectId,
    location: config.gemini.location,
  });

  return cachedClient;
}
