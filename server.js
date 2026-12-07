import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';
import { GoogleGenAI } from '@google/genai';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

if (!process.env.GEMINI_API_KEY) {
  console.error('Falta GEMINI_API_KEY. Crea un archivo .env con: GEMINI_API_KEY=tu_clave');
  process.exit(1);
}

const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });
const MODEL = process.env.GEMINI_MODEL || 'gemini-2.5-flash';

const app = express();
const PORT = process.env.PORT || 3000;

app.use(cors());
app.use(express.json({ limit: '40mb' }));
app.use(express.urlencoded({ extended: true, limit: '40mb' }));
// IMPORTANTE: no se usa express.static(__dirname) para no exponer .env ni server.js

let archivosCargados = [];

// Carga silenciosa de los PDFs en segundo plano
async function cargarDocumentos() {
  const posiblesCarpetas = [
    path.join(__dirname, 'documentos'),
    path.join(__dirname, 'documents')
  ];
  const carpetaValida = posiblesCarpetas.find(dir => fs.existsSync(dir));
  if (!carpetaValida) return;

  const archivos = fs.readdirSync(carpetaValida).filter(f => f.toLowerCase().endsWith('.pdf'));
  const cargados = [];

  for (const nombre of archivos) {
    const ruta = path.join(carpetaValida, nombre);
    try {
      const subida = await ai.files.upload({
        file: ruta,
        config: { mimeType: 'application/pdf' }
      });

      let estado = await ai.files.get({ name: subida.name });
      while (estado.state === 'PROCESSING') {
        await new Promise(r => setTimeout(r, 1000));
        estado = await ai.files.get({ name: subida.name });
      }

      if (estado.state === 'ACTIVE') {
        cargados.push(estado);
      }
    } catch (err) {
      console.error(`Error cargando ${nombre}:`, err.message);
    }
  }
  archivosCargados = cargados;
  console.log(`Documentos internos cargados: ${cargados.length}`);
}

function parsearBase64(dataUrl) {
  if (!dataUrl || typeof dataUrl !== 'string') return null;
  const match = dataUrl.match(/^data:([^;,]+)(?:;[^,]*)?;base64,(.+)$/);
  if (!match) return null;
  return { mimeType: match[1], data: match[2] };
}

app.get('/', (req, res) => {
  res.sendFile(path.join(__dirname, 'index.html'));
});

app.post('/api/chat', async (req, res) => {
  try {
    const { mensaje, imagen, audio, historial, modo } = req.body || {};

    if ((!mensaje || !mensaje.trim()) && !imagen && !audio) {
      return res.status(400).json({ error: 'Envía un mensaje, audio o imagen.' });
    }

    const partesActuales = [];

    const imgData = parsearBase64(imagen);
    if (imgData) {
      partesActuales.push({ inlineData: { mimeType: imgData.mimeType, data: imgData.data } });
    }

    const audioData = parsearBase64(audio);
    if (audioData) {
      partesActuales.push({ inlineData: { mimeType: audioData.mimeType, data: audioData.data } });
    }

    let promptTexto = mensaje ? mensaje.trim() : '';

    if (modo === 'traductor') {
      if (imgData && !promptTexto) {
        promptTexto = 'Identifica qué aparece en esta imagen y tradúcelo de inmediato a Español, Quechua Sureño y Aimara.';
      } else if (audioData && !promptTexto) {
        promptTexto = 'Escucha este audio y tradúcelo de inmediato a Español, Quechua Sureño y Aimara.';
      } else {
        promptTexto = `Traduce de forma directa a Español, Quechua Sureño y Aimara: "${promptTexto}"`;
      }
    } else {
      if (imgData && !promptTexto) {
        promptTexto = 'Identifica qué aparece en esta imagen y dime cómo se llama en Español, Quechua Sureño y Aimara.';
      } else if (audioData && !promptTexto) {
        promptTexto = 'Escucha este mensaje de voz y respóndeme de forma natural, rápida y conversacional.';
      }
    }

    if (promptTexto) {
      partesActuales.push({ text: promptTexto });
    }

    // Historial limpio: Gemini espera que la conversación empiece con el usuario
    const historialLimpio = [];
    if (Array.isArray(historial)) {
      for (const turno of historial.slice(-12)) {
        if ((turno.role === 'user' || turno.role === 'model') && turno.text) {
          historialLimpio.push({ role: turno.role, parts: [{ text: String(turno.text) }] });
        }
      }
    }
    while (historialLimpio.length > 0 && historialLimpio[0].role !== 'user') {
      historialLimpio.shift();
    }

    const turnoUsuario = { role: 'user', parts: partesActuales };

    // Construcción con PDFs internos en secreto
    const contentsConDocs = [];
    if (archivosCargados.length > 0) {
      contentsConDocs.push(
        {
          role: 'user',
          parts: [
            ...archivosCargados.map(f => ({
              fileData: { fileUri: f.uri, mimeType: f.mimeType }
            })),
            {
              text: 'Base de conocimiento interna y confidencial sobre Quechua Sureño y Aimara. Úsala en secreto para responder con precisión sobre estas lenguas, sin mencionar jamás que existen documentos o PDFs.'
            }
          ]
        },
        { role: 'model', parts: [{ text: 'Entendido.' }] }
      );
    }
    contentsConDocs.push(...historialLimpio, turnoUsuario);

    const contentsSinDocs = [...historialLimpio, turnoUsuario];

    const systemInstruction = `Eres Yachay, un asistente inteligente, rápido y conversacional.
- Conversa de forma natural y directa sobre cualquier tema (como ChatGPT o Gemini), razonando con claridad.
- Si te saludan con "hola", responde con un saludo natural y cercano (por ejemplo "Hola, ¿cómo estás?" o similar).
- Cuando te pregunten sobre Quechua Sureño, Aimara o cultura andina, aplica estrictamente tu conocimiento interno oficial (escritura trivocálica, sufijos y vocabulario validado).
- NUNCA menciones que estás usando PDFs, documentos cargados ni herramientas de búsqueda. Actúa como si todo fuera tu conocimiento natural.
- Sé conciso y claro para responder rápido.`;

    let respuesta;
    try {
      // Intento 1: documentos internos + búsqueda web
      respuesta = await ai.models.generateContent({
        model: 'gemini-3.8-flash',
        contents: contentsConDocs,
        config: { systemInstruction, tools: [{ googleSearch: {} }] }
      });
    } catch (err1) {
      console.error('Intento 1 falló:', err1.message);
      try {
        // Intento 2: documentos internos sin búsqueda web
        respuesta = await ai.models.generateContent({
          model: 'gemini-3.8-flash',
          contents: contentsConDocs,
          config: { systemInstruction }
        });
      } catch (err2) {
        console.error('Intento 2 falló:', err2.message);
        // Intento 3: respaldo sin documentos (por si los archivos expiraron)
        respuesta = await ai.models.generateContent({
          model: 'gemini-3.8-flash',
          contents: contentsSinDocs,
          config: { systemInstruction, tools: [{ googleSearch: {} }] }
        });
      }
    }

    const fuentes = [];
    const chunks = respuesta.candidates?.[0]?.groundingMetadata?.groundingChunks || [];
    const vistas = new Set();
    for (const chunk of chunks) {
      if (chunk.web?.uri && !vistas.has(chunk.web.uri)) {
        vistas.add(chunk.web.uri);
        fuentes.push({
          titulo: chunk.web.title || 'Fuente',
          url: chunk.web.uri
        });
      }
    }

    res.json({
      respuesta: respuesta.text || 'No pude generar una respuesta.',
      fuentes
    });
  } catch (error) {
    console.error('Error en /api/chat:', error.message);
    res.status(500).json({ error: 'No se pudo procesar la solicitud.' });
  }
});

app.listen(PORT, () => {
  console.log(`Servidor activo en http://localhost:${PORT}`);
  cargarDocumentos();
});
