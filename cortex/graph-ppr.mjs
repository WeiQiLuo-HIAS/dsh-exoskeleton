/**
 * Zero-LLM explicit Concept-Passage heterogeneous graph & local sparse Personalized PageRank (PPR).
 *
 * Inspired by HippoRAG 2:
 *  - Deterministic explicit edges (Markdown links, headings, file refs, code symbols, shared entities)
 *    connect sparse concept nodes <-> dense original passage chunks.
 *  - Node Specificity weighting `1 / |P_i|` suppresses high-frequency hub hairballs.
 *  - 15-20 power-iteration steps converge in milliseconds and ALWAYS return original passage chunk IDs.
 */

const MAX_CONCEPT_DEGREE = 240;
const ACTIVE_FRONTIER_CAP = 260;

/**
 * Load the bipartite Concept <-> Chunk adjacency lists from SQLite into compact memory maps.
 * Only loads concepts with degree <= MAX_CONCEPT_DEGREE to prevent dense hairballs.
 */
export function loadSparseGraph(db, opts = {}) {
  const maxDegree = opts.maxDegree || MAX_CONCEPT_DEGREE;
  const conceptToChunks = new Map();
  const chunkToConcepts = new Map();
  const conceptMeta = new Map();
  const labelToKeys = new Map();

  const conceptRows = db
    .prepare("SELECT id, key, kind, label, doc_freq FROM concepts WHERE doc_freq >= 1 AND doc_freq <= ?")
    .all(maxDegree);

  const idToKey = new Map();
  for (const row of conceptRows) {
    idToKey.set(row.id, row.key);
    const deg = Math.max(1, Number(row.doc_freq) || 1);
    conceptMeta.set(row.key, {
      id: row.id,
      key: row.key,
      kind: row.kind,
      label: row.label,
      degree: deg,
      specificity: 1 / deg,
    });
    const normLabel = String(row.label || "").toLowerCase();
    if (normLabel) {
      let arr = labelToKeys.get(normLabel);
      if (!arr) {
        arr = [];
        labelToKeys.set(normLabel, arr);
      }
      arr.push(row.key);
    }
  }

  // Only include edges whose concept passed the hairball filter; prioritize cortex/archive and explicit tape refs.
  const edgeRows = db
    .prepare(`
      SELECT cc.chunk_id, cc.concept_id, cc.weight, c.bucket, c.status
      FROM chunk_concepts cc
      JOIN chunks c ON c.chunk_id = cc.chunk_id
    `)
    .all();

  const chunkMeta = new Map();
  for (const row of edgeRows) {
    const key = idToKey.get(row.concept_id);
    if (!key) continue;
    const chunkId = row.chunk_id;
    const weight = Number(row.weight) || 1.0;

    if (!chunkMeta.has(chunkId)) {
      chunkMeta.set(chunkId, { bucket: row.bucket, status: row.status });
    }

    let cList = conceptToChunks.get(key);
    if (!cList) {
      cList = [];
      conceptToChunks.set(key, cList);
    }
    cList.push({ chunkId, w: weight });

    let pList = chunkToConcepts.get(chunkId);
    if (!pList) {
      pList = [];
      chunkToConcepts.set(chunkId, pList);
    }
    pList.push({ conceptKey: key, w: weight });
  }

  // Precompute normalized out-degree sums for fast power iterations
  const chunkWeightSum = new Map();
  for (const [chunkId, edges] of chunkToConcepts.entries()) {
    let sum = 0;
    for (const e of edges) {
      const spec = conceptMeta.get(e.conceptKey)?.specificity ?? 1;
      sum += e.w * Math.sqrt(spec);
    }
    chunkWeightSum.set(chunkId, sum || 1);
  }

  const conceptWeightSum = new Map();
  for (const [key, edges] of conceptToChunks.entries()) {
    let sum = 0;
    for (const e of edges) sum += e.w;
    conceptWeightSum.set(key, sum || 1);
  }

  return {
    conceptToChunks,
    chunkToConcepts,
    conceptMeta,
    chunkMeta,
    labelToKeys,
    chunkWeightSum,
    conceptWeightSum,
    nodeCount: chunkToConcepts.size + conceptToChunks.size,
  };
}

function pruneTopK(map, cap) {
  if (map.size <= cap) return map;
  const sorted = [...map.entries()].sort((a, b) => b[1] - a[1]).slice(0, cap);
  return new Map(sorted);
}

/**
 * Find seed concept keys matching normalized query terms.
 */
export function matchSeedConcepts(graph, queryTerms) {
  const seeds = new Map();
  if (!graph || !Array.isArray(queryTerms) || queryTerms.length === 0) return seeds;

  const cleanTerms = [...new Set(queryTerms.map((t) => String(t || "").trim().toLowerCase()).filter((t) => t.length >= 2))];
  for (const term of cleanTerms) {
    // 1. Exact label hit
    const exactKeys = graph.labelToKeys.get(term);
    if (exactKeys) {
      for (const k of exactKeys) {
        const meta = graph.conceptMeta.get(k);
        if (!meta) continue;
        const boost = 2.0 * meta.specificity;
        seeds.set(k, (seeds.get(k) || 0) + boost);
      }
      continue;
    }
    // 2. Substring match on concept labels when graph is reasonably sized
    if (term.length >= 2 && graph.conceptMeta.size <= 12000) {
      for (const [key, meta] of graph.conceptMeta.entries()) {
        if (meta.kind === "domain") continue;
        if (meta.label.includes(term) || (meta.label.length >= 3 && term.includes(meta.label))) {
          const overlapRatio = Math.min(term.length, meta.label.length) / Math.max(term.length, meta.label.length);
          const boost = overlapRatio * 1.1 * meta.specificity;
          seeds.set(key, (seeds.get(key) || 0) + boost);
        }
      }
    }
  }
  return seeds;
}

/**
 * Execute lightweight sparse Personalized PageRank over the bipartite Concept <-> Chunk graph.
 *
 * Always terminates at original passage chunk IDs (never concept stubs) and attaches
 * explainable `viaConcepts` showing which explicit concepts bridged the hop(s).
 */
export function runSparsePpr(graph, opts = {}) {
  if (!graph || graph.chunkToConcepts.size === 0) return [];

  const queryTerms = Array.isArray(opts.queryTerms) ? opts.queryTerms : [];
  const seedChunks = Array.isArray(opts.seedChunks) ? opts.seedChunks : [];
  const includeArchive = opts.includeArchive === true;
  const includeTape = opts.includeTape !== false;
  const damping = typeof opts.damping === "number" ? opts.damping : 0.85;
  const iterations = Math.max(10, Math.min(25, Number(opts.iterations) || 18));
  const topK = Math.max(1, Math.min(80, Number(opts.topK) || 24));

  const isChunkAllowed = (chunkId) => {
    const meta = graph.chunkMeta.get(chunkId);
    if (!meta) return false;
    if (meta.status === "archived" && !includeArchive) return false;
    if (meta.bucket === "tape" && !includeTape) return false;
    return true;
  };

  // Build teleportation distribution across matched concepts and high-confidence lexical seed passages
  const conceptTeleport = matchSeedConcepts(graph, queryTerms);
  const chunkTeleport = new Map();
  const seedChunkSet = new Set();

  for (const s of seedChunks) {
    if (!s || !s.chunkId || !isChunkAllowed(s.chunkId)) continue;
    if (!graph.chunkToConcepts.has(s.chunkId)) continue;
    const w = Math.max(0.05, Number(s.weight) || 1.0);
    chunkTeleport.set(s.chunkId, (chunkTeleport.get(s.chunkId) || 0) + w);
    seedChunkSet.add(s.chunkId);
  }

  if (conceptTeleport.size === 0 && chunkTeleport.size === 0) return [];

  // Normalize teleport masses (concepts 0.55, seed passages 0.45 when both exist)
  const normMap = (m, targetMass) => {
    let sum = 0;
    for (const v of m.values()) sum += v;
    if (sum <= 0) return;
    const scale = targetMass / sum;
    for (const [k, v] of m.entries()) m.set(k, v * scale);
  };
  if (conceptTeleport.size > 0 && chunkTeleport.size > 0) {
    normMap(conceptTeleport, 0.55);
    normMap(chunkTeleport, 0.45);
  } else if (conceptTeleport.size > 0) {
    normMap(conceptTeleport, 1.0);
  } else {
    normMap(chunkTeleport, 1.0);
  }

  let conceptRank = new Map(conceptTeleport);
  let chunkRank = new Map(chunkTeleport);
  const chunkEvidence = new Map();

  for (let step = 0; step < iterations; step += 1) {
    // Half-step A: Passage -> Concept (weighted by edge weight * sqrt(Node Specificity))
    const nextConcept = new Map();
    for (const [k, v] of conceptTeleport.entries()) {
      nextConcept.set(k, (1 - damping) * v);
    }
    for (const [chunkId, score] of chunkRank.entries()) {
      if (score < 1e-6) continue;
      const edges = graph.chunkToConcepts.get(chunkId);
      if (!edges || edges.length === 0) continue;
      const denom = graph.chunkWeightSum.get(chunkId) || 1;
      for (const e of edges) {
        const meta = graph.conceptMeta.get(e.conceptKey);
        if (!meta) continue;
        const delta = damping * score * ((e.w * Math.sqrt(meta.specificity)) / denom);
        nextConcept.set(e.conceptKey, (nextConcept.get(e.conceptKey) || 0) + delta);
      }
    }
    conceptRank = pruneTopK(nextConcept, ACTIVE_FRONTIER_CAP);

    // Half-step B: Concept -> Passage (weighted by Node Specificity 1 / |P_i|)
    const nextChunk = new Map();
    for (const [id, v] of chunkTeleport.entries()) {
      nextChunk.set(id, (1 - damping) * v);
    }
    for (const [conceptKey, score] of conceptRank.entries()) {
      if (score < 1e-6) continue;
      const meta = graph.conceptMeta.get(conceptKey);
      const edges = graph.conceptToChunks.get(conceptKey);
      if (!meta || !edges || edges.length === 0) continue;
      const denom = graph.conceptWeightSum.get(conceptKey) || 1;
      // Apply Node Specificity penalty against broad hubs
      const specFactor = 1 / Math.pow(meta.degree, 0.75);
      for (const e of edges) {
        if (!isChunkAllowed(e.chunkId)) continue;
        const delta = damping * score * (e.w / denom) * specFactor;
        if (delta <= 1e-7) continue;
        nextChunk.set(e.chunkId, (nextChunk.get(e.chunkId) || 0) + delta);
        // Track top bridging concepts for explainability
        if (step >= 1 && meta.kind !== "domain") {
          let ev = chunkEvidence.get(e.chunkId);
          if (!ev) {
            ev = new Map();
            chunkEvidence.set(e.chunkId, ev);
          }
          ev.set(meta.label, (ev.get(meta.label) || 0) + delta);
        }
      }
    }
    chunkRank = pruneTopK(nextChunk, ACTIVE_FRONTIER_CAP);
  }

  // Final output strictly contains original passage chunk IDs
  const results = [];
  for (const [chunkId, rawScore] of chunkRank.entries()) {
    if (!isChunkAllowed(chunkId) || rawScore <= 1e-6) continue;
    const evMap = chunkEvidence.get(chunkId);
    const viaConcepts = evMap
      ? [...evMap.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([lbl]) => lbl)
      : [];
    const isMultiHop = !seedChunkSet.has(chunkId);
    // Slightly preserve cross-document multi-hop passages so seed passages don't completely crowd them out
    const adjustedScore = isMultiHop && viaConcepts.length > 0 ? rawScore * 1.25 : rawScore;
    results.push({
      chunkId,
      score: adjustedScore,
      rawScore,
      viaConcepts,
      isMultiHop,
    });
  }

  results.sort((a, b) => b.score - a.score);
  return results.slice(0, topK);
}
