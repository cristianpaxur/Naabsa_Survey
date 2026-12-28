import type { PhotoSlot } from '@naabsa/core';
import { isValidPhotoCrop, type PhotoCrop } from '@naabsa/core/photo-assignments';

/**
 * Gate de avanço (RF-19 relaxado por política do cliente): as FOTOS NUNCA são
 * obrigatórias — muitas vezes são ruins ou não cabem no documento — então nenhum
 * slot bloqueia o avanço. Mantemos a assinatura (UI + Server Action usam) e
 * retornamos sempre vazio. Os slots seguem existindo e aceitando fotos.
 */
export function pendingRequiredSlots(
  slots: PhotoSlot[],
  counts: Record<string, number>,
): PhotoSlot[] {
  // Fotos nunca são obrigatórias → exigimos 0; nenhum slot fica pendente.
  const REQUIRED = 0;
  return slots.filter((slot) => (counts[slot.id] ?? 0) < REQUIRED);
}

export interface AssignedPhotoState {
  slot_id: string;
  status: string;
  processed_path: string | null;
  ai_suggested: boolean;
  crop?: PhotoCrop | null;
}

/** Motivo que impede criar o Word sem perder uma foto já atribuída. */
export function photoAdvanceBlockReason(
  photos: AssignedPhotoState[],
): string | null {
  if (photos.some(p => p.status === 'error' || (p.status === 'done' && !p.processed_path))) {
    return 'O processamento de uma foto falhou. Tente novamente, substitua ou remova a foto para continuar.';
  }
  const invalid = photos.find(p => p.crop != null && !isValidPhotoCrop(p.crop));
  if (invalid) return `Confira o recorte em ${invalid.slot_id}. Refazer o recorte ou remover a foto permite continuar.`;
  if (photos.some((photo) => photo.ai_suggested)) {
    return 'Confirme ou remova as sugestões de foto antes de avançar.';
  }
  if (
    photos.some((photo) => photo.status !== 'done' || !photo.processed_path)
  ) {
    return 'Aguarde o processamento das fotos antes de avançar.';
  }
  return null;
}
