import express from 'express';
import cors from 'cors';
import dotenv from 'dotenv';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';
import { GoogleGenAI } from '@google/genai';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = process.env.PORT || 3000;

// Configuración de límites amplios para recibir imágenes en base64
app.use(cors());
app.use(express.json({ limit: '30mb' }));
app.use(express.urlencoded({ extended: true, limit: '30mb' }));

// Servir archivos estáticos (index.html en raíz o carpeta public)
app.use(express.static(__dirname));
if (fs.existsSync(path.join(__dirname, 'public'))) {
  app.use(express.static(path.join(__dirname, 'public')));
}

app.get('/', (req, res) => {
  const rootIndex = path.join(__dirname, 'index.html');
  const publicIndex = path.join(__dirname, 'public', 'index.html');
  if (fs.existsSync(rootIndex)) {
    return res.sendFile(rootIndex);
  }
  if (fs.existsSync(publicIndex)) {
    return res.sendFile(publicIndex);
  }
  res.status(404).send('No se encontró el archivo index.html.');
});

// Inicialización del SDK oficial de Google Gen AI
const ai = new GoogleGenAI({});

// Array de referencias a los documentos cargados en la API
let archivosCargados = [];

// Subir e indexar los PDFs de la carpeta ./documentos al iniciar el servidor
async function cargarDocumentos() {
  const carpetaDocs = path.join(__dirname, 'documentos');

  if (!fs.existsSync(carpetaDocs)) {
    console.warn(`[AVISO] Creando la carpeta: ${carpetaDocs}`);
    fs.mkdirSync(carpetaDocs, { recursive: true });
    console.warn('[AVISO] Coloca tus documentos PDF dentro de la carpeta "documentos".');
    return;
  }

  const archivos = fs.readdirSync(carpetaDocs).filter(f => f.toLowerCase().endsWith('.pdf'));

  if (archivos.length === 0) {
    console.warn('[AVISO] No se encontraron archivos PDF en la carpeta "documentos".');
    return;
  }

  console.log(`Cargando ${archivos.length} archivo(s) PDF a la API de Gemini...`);

  for (const nombre of archivos) {
    const ruta = path.join(carpetaDocs, nombre);
    try {
      console.log(`Subiendo: ${nombre}...`);
      const subida = await ai.files.upload({
        file: ruta,
        mimeType: 'application/pdf',
      });

      let estado = await ai.files.get({ name: subida.name });
      while (estado.state === 'PROCESSING') {
        console.log(`Procesando archivo: ${nombre}...`);
        await new Promise((r) => setTimeout(r, 2000));
        estado = await ai.files.get({ name: subida.name });
      }

      if (estado.state === 'FAILED') {
        throw new Error(`Falló el procesamiento de ${nombre} en Gemini API`);
      }

      archivosCargados.push(estado);
      console.log(`✓ Documento listo: ${nombre}`);
    } catch (err) {
      console.error(`✗ Error al cargar ${nombre}:`, err.message);
    }
  }

  console.log(`Total: ${archivosCargados.length} documento(s) listos para consulta.`);
}

// Endpoint del Chat interactivo
app.post('/api/chat', async (req, res) => {
  try {
    const { mensaje, imagen, historial } = req.body;

    if ((!mensaje || mensaje.trim() === '') && !imagen) {
      return res.status(400).json({ error: 'Debes enviar un mensaje o una imagen.' });
    }

    if (archivosCargados.length === 0) {
      return res.status(503).json({
        error: 'No hay documentos PDF cargados en el servidor. Asegúrate de colocarlos en la carpeta "documentos".'
      });
    }

    // 1. Mensaje inicial con los archivos de referencia cargados
    const contents = [
      {
        role: 'user',
        parts: [
          ...archivosCargados.map(f => ({
            fileData: {
              fileUri: f.uri,
              mimeType: f.mimeType
            }
          })),
          {
            text: 'Aquí están los documentos oficiales de Quechua Sureño y Aimara (manuales de ortografía, gramática, literatura y vocabularios pedagógicos del MINEDU). Consúltalos para todas las respuestas de esta conversación.'
          }
        ]
      },
      {
        role: 'model',
        parts: [
          {
            text: 'Entendido. He procesado todos los documentos oficiales de Quechua Sureño y Aimara. Responderé a todas tus preguntas y analizaré imágenes ciñéndome estrictamente a las reglas, léxico y contenido de estos documentos.'
          }
        ]
      }
    ];

    // 2. Incorporar el historial previo de conversación si existe
    if (Array.isArray(historial)) {
      for (const turno of historial) {
        if (turno.role === 'user' || turno.role === 'model') {
          contents.push({
            role: turno.role,
            parts: [{ text: turno.text || '' }]
          });
        }
      }
    }

    // 3. Preparar el turno actual del usuario
    const partesActuales = [];

    // Si el usuario envió una imagen (desde cámara o archivo en Base64)
    if (imagen && typeof imagen === 'string' && imagen.includes('base64,')) {
      const match = imagen.match(/^data:([A-Za-z-+\/]+);base64,(.+)$/);
      if (match) {
        const mimeType = match[1];
        const data = match[2];
        partesActuales.push({
          inlineData: {
            data: data,
            mimeType: mimeType
          }
        });
      }
    }

    // Preparar el texto del usuario
    let promptTexto = mensaje ? mensaje.trim() : '';

    if (imagen) {
      if (promptTexto === '') {
        promptTexto = 'Por favor, identifica detalladamente el objeto, animal, planta o elemento visible en esta fotografía. Indica su nombre y traducción exacta tanto en Quechua Sureño como en Aimara, explicando su significado o uso cultural basándote en los documentos oficiales.';
      } else {
        promptTexto += '\n\n[Instrucción de análisis de imagen: Identifica lo que aparece en la imagen y traduce o explica su denominación tanto en Quechua Sureño como en Aimara según los documentos oficiales].';
      }
    }

    partesActuales.push({ text: promptTexto });

    contents.push({
      role: 'user',
      parts: partesActuales
    });

    // Llamada al modelo multimodal gemini-1.5-flash-lite
    const respuesta = await ai.models.generateContent({
      model: 'gemini-1.5-flash-lite',
      contents: contents,
      config: {
        systemInstruction: `Eres un asistente experto y pedagógico en las lenguas Quechua Sureño y Aimara.
Tu conocimiento debe provenir EXCLUSIVAMENTE de los documentos PDF proporcionados por el Ministerio de Educación del Perú adjuntados al inicio de la sesión.
Directrices:
1. Responde a preguntas ortográficas, gramaticales, lexicales y pedagógicas citando los ejemplos y normas de los documentos oficiales (alfabeto trivocálico, manejo de consonantes laringalizadas, sufijos validados, neologismos, etc.).
2. Cuando el usuario te envíe una fotografía o imagen:
   - Identifica con precisión qué objeto, ser vivo, herramienta o elemento aparece.
   - Proporciona el nombre en Quechua Sureño y en Aimara, respetando estrictamente la escritura oficial y citando sinónimos o variantes si los documentos los contemplan.
   - Brinda una breve explicación cultural o de uso según lo que consignan los textos de saberes andinos de los documentos.
3. Si el usuario realiza una pregunta sobre algo que NO existe en los documentos ni puede responderse con ellos, responde únicamente: "Esa información no se encuentra en los documentos proporcionados."`
      }
    });

    res.json({ respuesta: respuesta.text });
  } catch (error) {
    console.error('Error en el endpoint de chat:', error);
    res.status(500).json({
      error: 'Ocurrió un error al procesar tu solicitud.',
      detalle: error.message
    });
  }
});

// Iniciar servidor
app.listen(PORT, async () => {
  console.log(`===============================================`);
  console.log(`Servidor activo en: http://localhost:${PORT}`);
  console.log(`===============================================`);
  await cargarDocumentos();
});