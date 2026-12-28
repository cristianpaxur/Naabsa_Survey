import { describe, it, expect } from 'vitest';
import type { PhotoSlot } from '@naabsa/core';
import { pendingRequiredSlots, photoAdvanceBlockReason } from './photo-gate';

const slots: PhotoSlot[] = [
  { id: 'draft_fwd', label: 'Calado de proa', aspect: '4:3', required: true, max: 1 },
  { id: 'holds', label: 'Porões', aspect: '16:9', required: true, min: 2, max: 6 },
  { id: 'general', label: 'Vista geral', aspect: '16:9', required: false, max: 2 },
];

describe('pendingRequiredSlots — fotos nunca obrigatórias (política do cliente)', () => {
  it('retorna vazio mesmo com slots required não preenchidos', () => {
    expect(pendingRequiredSlots(slots, {})).toEqual([]);
    expect(pendingRequiredSlots(slots, { holds: 1 })).toEqual([]);
  });

  it('retorna vazio sem nenhuma foto', () => {
    expect(pendingRequiredSlots(slots, {})).toHaveLength(0);
  });

  it('retorna vazio quando não há slots', () => {
    expect(pendingRequiredSlots([], {})).toEqual([]);
  });
});

describe('photoAdvanceBlockReason', () => {
  it('orienta corrigir um recorte corrompido, sem liberar a imagem inteira', () => {
    const photo = { slot_id: 'cover', status: 'done', processed_path: 'cover.jpg', ai_suggested: false };
    expect(photoAdvanceBlockReason([{ ...photo, crop: { x: .25, y: 0, width: .76, height: .2 } }])).toMatch(/recorte/i);
    expect(photoAdvanceBlockReason([{ ...photo, crop: { x: .25, y: 0, width: .75, height: .2 } }])).toBeNull();
  });
  it('uma foto com falha exige ação, em vez de sugerir espera sem fim', () => {
    expect(photoAdvanceBlockReason([{
      slot_id: 'cover', status: 'error', processed_path: null, ai_suggested: false,
    }])).toMatch(/remova|substitua/i);
  });
  it('bloqueia uma sugestão ainda não confirmada', () => {
    expect(photoAdvanceBlockReason([{
      slot_id: 'cover', status: 'done', processed_path: 'cover.jpg', ai_suggested: true,
    }])).toMatch(/Confirme ou remova/);
  });

  it('bloqueia uma foto atribuída que ainda está processando', () => {
    expect(photoAdvanceBlockReason([{
      slot_id: 'cover', status: 'pending', processed_path: null, ai_suggested: false,
    }])).toMatch(/Aguarde o processamento/);
  });

  it('libera fotos confirmadas e prontas', () => {
    expect(photoAdvanceBlockReason([{
      slot_id: 'cover', status: 'done', processed_path: 'cover.jpg', ai_suggested: false,
    }])).toBeNull();
  });
});
