import "dotenv/config";
import { LINKEDIN_POST_DATASET } from "../dataset/linkedin-posts-sample.js";
import { ClassificationBatchProcessor } from "../services/batch-processor.js";
import { JevClassifierAdapter } from "../services/jev.js";

function pct(numerator: number, denominator: number): string {
  if (denominator === 0) return "0.0%";
  return `${((numerator / denominator) * 100).toFixed(1)}%`;
}

async function main(): Promise<void> {
  const apiKey = process.env.TYPESAFE_API_KEY?.trim();
  const limitArg = process.argv.find((arg) => arg.startsWith("--limit="));
  const limit = limitArg
    ? Math.max(1, Number(limitArg.split("=")[1]))
    : LINKEDIN_POST_DATASET.length;

  const samples = LINKEDIN_POST_DATASET.slice(0, limit);

  if (!apiKey) {
    console.log(
      `[eval-dataset] Dataset verificado: ${LINKEDIN_POST_DATASET.length} publicaciones listas para evaluación.`,
    );
    console.log(
      "[eval-dataset] Configurá TYPESAFE_API_KEY en backend/.env para ejecutar la evaluación real contra Jev.",
    );
    return;
  }

  const adapter = new JevClassifierAdapter({
    apiKey,
    baseURL: process.env.TYPESAFE_BASE_URL,
    model: process.env.TYPESAFE_MODEL,
  });

  const processor = new ClassificationBatchProcessor(adapter, {
    concurrency: Number(process.env.JEV_CONCURRENCY ?? 4),
  });

  console.log(
    `[eval-dataset] Evaluando ${samples.length} publicaciones contra TypeSafe Jev (${adapter.modelName})...`,
  );

  const startedAt = Date.now();
  const results = await processor.processBatch(
    samples.map((s) => ({
      id: s.id,
      text: s.text,
      authorHeadline: s.authorHeadline,
    })),
  );
  const elapsedMs = Date.now() - startedAt;

  let exactCategory = 0;
  let jobTP = 0;
  let jobFP = 0;
  let jobFN = 0;
  let jobTN = 0;
  let recruiterCorrect = 0;
  let baitCorrect = 0;
  let errors = 0;

  for (let i = 0; i < samples.length; i += 1) {
    const sample = samples[i];
    const output = results[i];
    if (!output?.result) {
      errors += 1;
      console.error(`  [ERROR] ${sample.id}: ${output?.error ?? "sin respuesta"}`);
      continue;
    }

    const r = output.result;
    if (r.category === sample.expectedCategory) exactCategory += 1;

    if (sample.expectedIsJob && r.is_job) jobTP += 1;
    else if (!sample.expectedIsJob && r.is_job) jobFP += 1;
    else if (sample.expectedIsJob && !r.is_job) jobFN += 1;
    else jobTN += 1;

    if (r.is_recruiter === sample.expectedIsRecruiter) recruiterCorrect += 1;
    if (r.is_engagement_bait === sample.expectedIsEngagementBait) baitCorrect += 1;
  }

  const evaluated = samples.length - errors;
  console.log("\n=== Resultados de Evaluación con TypeSafe Jev ===");
  console.log(`Publicaciones evaluadas: ${evaluated}/${samples.length} (${elapsedMs} ms)`);
  console.log(`Precisión categoría exacta (11 clases): ${exactCategory}/${evaluated} (${pct(exactCategory, evaluated)})`);
  console.log(`Ofertas laborales -> TP: ${jobTP}, FP: ${jobFP}, FN: ${jobFN}, TN: ${jobTN}`);
  console.log(`  Precisión ofertas laborales: ${pct(jobTP, jobTP + jobFP)}`);
  console.log(`  Recall ofertas laborales:    ${pct(jobTP, jobTP + jobFN)}`);
  console.log(`Detección de recruiters:       ${recruiterCorrect}/${evaluated} (${pct(recruiterCorrect, evaluated)})`);
  console.log(`Detección de engagement bait:  ${baitCorrect}/${evaluated} (${pct(baitCorrect, evaluated)})`);
}

void main();
