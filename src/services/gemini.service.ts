
import { Injectable } from '@angular/core';
import { GoogleGenAI, GenerateContentResponse } from '@google/genai';
import type { Coordinates } from './location.service';

export interface GroundingSource {
    uri: string;
    title: string;
}

export interface MidpointInfo {
    text: string;
    sources: GroundingSource[];
}

@Injectable({
  providedIn: 'root',
})
export class GeminiService {
  private ai: GoogleGenAI | null = null;

  private getClient(): GoogleGenAI {
    if (!this.ai) {
      const apiKey = (typeof process !== 'undefined' && (process.env?.API_KEY || process.env?.GEMINI_API_KEY)) || '';
      this.ai = new GoogleGenAI({ apiKey: apiKey || '' });
    }
    return this.ai;
  }

  async getInfoForCoordinates(coords: Coordinates): Promise<MidpointInfo> {
    const prompt = `Tell me some interesting facts about the location at latitude ${coords.lat.toFixed(6)}, longitude ${coords.lng.toFixed(6)}. What is nearby? Mention popular points of interest, dining spots, nature parks, or landmarks convenient for meeting halfway.`;
    
    try {
      const client = this.getClient();
      const response: GenerateContentResponse = await client.models.generateContent({
        model: 'gemini-2.5-flash',
        contents: prompt,
        config: {
          tools: [{googleSearch: {}}],
        },
      });

      const text = response.text || 'No description returned for this midpoint location.';
      
      const groundingChunks = response.candidates?.[0]?.groundingMetadata?.groundingChunks || [];
      const sources: GroundingSource[] = groundingChunks
        .map((chunk: any) => ({
            uri: chunk.web?.uri || '',
            title: chunk.web?.title || 'Source'
        }))
        .filter((source: GroundingSource) => source.uri);

      return { text, sources };
    } catch (error) {
      console.error('Error fetching info from Gemini:', error);
      return {
        text: `Midway coordinates (${coords.lat.toFixed(4)}, ${coords.lng.toFixed(4)}) computed successfully. (Configure GEMINI_API_KEY to retrieve live AI place recommendations with Google Search grounding).`,
        sources: [],
      };
    }
  }
}

