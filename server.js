import express from 'express';
import cors from 'cors';
import { GoogleGenAI } from '@google/genai';

const app = express();
app.use(cors());
app.use(express.json());

// Reemplaza esto con tu API key de Google AI Studio y tu FILE_STORE_ID
const API_KEY = "AQ.Ab8RN6LeXREwfuMs8GiUY5TN5-QPFLtgQnUzDSg5EXn4vDD8Zw";
const FILE_STORE_ID = "fileSearchStores/bibliotecamineduquechuaaima-gzf134w626au";

const ai = new GoogleGenAI({ apiKey: process.env.API_KEY });

app.post('/chat', async (req, res) => {
  try {
    const { mensaje } = req.body;

    const response = await ai.models.generateContent({
      model: 'gemini-2.5-flash',
      contents: mensaje,
      config: {
        systemInstruction: "Eres un tutor amable que enseña Quechua y Aimara basándose estrictamente en los documentos de la biblioteca.",
        tools: [
          {
            fileSearch: {
              fileSearchStoreNames: [FILE_STORE_ID]
            }
          }
        ]
      }
    });

    res.json({ respuesta: response.text });
  } catch (error) {
    console.error("Error al consultar Gemini:", error);
    res.status(500).json({ error: "Hubo un problema al procesar tu consulta." });
  }
});

app.listen(3000, () => {
  console.log('Servidor listo y escuchando en ');
});