import { meshChunk, type ChunkMeshInput } from './mesher';

export interface MesherWorkerRequest {
  jobId: number;
  input: ChunkMeshInput;
}

export interface MesherWorkerResponse {
  jobId: number;
  chunkX: number;
  chunkY: number;
  lod: 0 | 1;
  vertices: Uint8Array;
  indices: Uint16Array | Uint32Array;
  vertexCount: number;
  indexCount: number;
}

const ctx = globalThis as unknown as {
  onmessage: ((ev: MessageEvent<MesherWorkerRequest>) => void) | null;
  postMessage: (message: MesherWorkerResponse, transfer?: Transferable[]) => void;
};

if (typeof ctx.postMessage === 'function' && !('Window' in globalThis)) {
  ctx.onmessage = (ev: MessageEvent<MesherWorkerRequest>) => {
    const { jobId, input } = ev.data;
    const output = meshChunk(input);
    const response: MesherWorkerResponse = {
      jobId,
      chunkX: output.chunkX,
      chunkY: output.chunkY,
      lod: output.lod,
      vertices: output.vertices,
      indices: output.indices,
      vertexCount: output.vertexCount,
      indexCount: output.indexCount,
    };
    ctx.postMessage(response, [output.vertices.buffer, output.indices.buffer]);
  };
}
