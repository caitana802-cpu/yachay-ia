import express from 'express';
import cors from 'cors';
import path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenAI } from '@google/genai';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
app.use(cors());
app.use(express.json({ limit: '10mb' })); // Permite recibir fotos pesadas

// Sirve los archivos de la carpeta actual (incluyendo index.html)
app.use(express.static(__dirname));

const FILE_STORE_ID = "fileSearchStores/bibliotecamineduquechuaaima-gzf134w626au";
const ai = new GoogleGenAI({ apiKey: process.env.API_KEY });

// Ruta principal: entrega la interfaz HTML
app.get('/', (req, res) => {
  res.sendFile(path.join(__dirname, 'index.html'));
});

// Ruta para el chat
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
    console.error("Error en /chat:", error);
    res.status(500).json({ error: "Hubo un problema al procesar tu consulta." });
  }
});

// Ruta para traducir fotos
app.post('/traducir', async (req, res) => {
  try {
    const { imagen, tipo, idioma } = req.body;

    const response = await ai.models.generateContent({
      model: 'gemini-2.5-flash',
      contents: [
        {
          inlineData: {
            data: imagen,
            mimeType: tipo || 'image/jpeg'
          }
        },
        `Extrae el texto de esta imagen y tradúcelo al ${idioma}. Si no hay texto legible, describe brevemente lo que ves en ${idioma}.`
      ]
    });

    res.json({ traduccion: response.text });
  } catch (error) {
    console.error("Error en /traducir:", error);
    res.status(500).json({ error: "No se pudo traducir la imagen." });
  }
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
  console.log(`Servidor listo y escuchando en el puerto ${PORT}`);
});