// Paridad Keras ↔ TF.js: ejecuta el modelo YA CONVERTIDO (el mismo que descarga la app) sobre imágenes de prueba
// preprocesadas por Python (uint8 224×224×3 en un .bin) y escribe sus probabilidades. Así la exactitud que se publica
// es la del modelo que corre en el teléfono, no la de Keras.
import * as tf from '@tensorflow/tfjs';
import fs from 'node:fs';
const [dir, binPath, n, tam, out] = process.argv.slice(2);
const mj = JSON.parse(fs.readFileSync(`${dir}/model.json`));
const io = { load: async () => {
  const bufs = mj.weightsManifest.flatMap((g) => g.paths.map((p) => fs.readFileSync(`${dir}/${p}`)));
  const all = Buffer.concat(bufs);
  return { modelTopology: mj.modelTopology, weightSpecs: mj.weightsManifest.flatMap((g) => g.weights),
    weightData: all.buffer.slice(all.byteOffset, all.byteOffset + all.length), format: mj.format,
    generatedBy: mj.generatedBy, convertedBy: mj.convertedBy, signature: mj.signature, userDefinedMetadata: mj.userDefinedMetadata };
} };
const m = await tf.loadGraphModel(io);
const raw = fs.readFileSync(binPath), N = +n, S = +tam, px = S * S * 3, res = [];
for (let i = 0; i < N; i++) {
  const x = tf.tensor4d(new Uint8Array(raw.buffer, raw.byteOffset + i * px, px), [1, S, S, 3], 'int32').toFloat();
  const y = m.execute(x); res.push(Array.from((Array.isArray(y) ? y[0] : y).dataSync())); tf.dispose([x, y]);
}
fs.writeFileSync(out, JSON.stringify(res));
