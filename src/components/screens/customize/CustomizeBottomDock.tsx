'use client';

import type { CSSProperties, ReactNode } from 'react';
import {
  isAccessoryUnlocked,
  isExclusive,
  type AccessoryDef,
} from '../../../game/data/accessories';
import { GLASSES, RIMS, type CosmeticRequirement } from '../../../game/data/cosmetics';
import {
  describeRequirement,
  isGlassUnlocked,
  isRimUnlocked,
} from '../../../game/garage';
import type { AccessorySlot, CarCosmetics, CarId, CarSpec, CarUsage } from '../../../game/types';
import styles from '../../garageCustom.module.css';

export type CustomizeTab = 'glass' | 'rim' | 'accessories';

function LockIcon() {
  return (
    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" aria-hidden="true">
      <rect x="4" y="11" width="16" height="10" rx="2" />
      <path d="M8 11V7a4 4 0 0 1 8 0v4" />
    </svg>
  );
}

function CustomizeItemCard({
  active,
  preview = false,
  locked = false,
  pressed,
  ariaLabel,
  onClick,
  visual,
  label,
  equipped,
}: {
  active: boolean;
  preview?: boolean;
  locked?: boolean;
  pressed: boolean;
  ariaLabel: string;
  onClick: () => void;
  visual: ReactNode;
  label: string;
  equipped: boolean;
}) {
  return (
    <button
      type="button"
      className={`${styles.itemCard} ${styles.itemStripCard}`}
      data-active={active}
      data-preview={preview}
      data-locked={locked}
      aria-pressed={pressed}
      aria-label={ariaLabel}
      onClick={onClick}
      data-nav
    >
      {locked && (
        <span className={styles.lockBadge} aria-hidden="true">
          <LockIcon />
        </span>
      )}
      {visual}
      <span className={styles.itemLabel}>{label}</span>
      {equipped && <span className={styles.itemState}>Terpasang</span>}
    </button>
  );
}

export default function CustomizeBottomDock({
  carId,
  carSpec,
  carUsage,
  hasGlass,
  equipped,
  equippedAccessories,
  tab,
  activeSlot,
  activeSlotLabel,
  availableSlots,
  slotAccessories,
  carAccessoriesCount,
  unlockedAccCount,
  equippedLabel,
  activePreviewId,
  lockedPreviewReq,
  lockedProgress,
  previewGlass,
  previewRim,
  previewAccessory,
  onSelectTab,
  onSelectSlot,
  onPreviewGlass,
  onPreviewRim,
  onPreviewAccessory,
  onSelectCosmetic,
  onSelectAccessory,
}: {
  carId: CarId;
  carSpec: CarSpec;
  carUsage: Partial<Record<CarId, CarUsage>>;
  hasGlass: boolean;
  equipped: CarCosmetics;
  equippedAccessories: Partial<Record<AccessorySlot, string>>;
  tab: CustomizeTab;
  activeSlot: AccessorySlot;
  activeSlotLabel: string;
  availableSlots: { id: AccessorySlot; label: string }[];
  slotAccessories: AccessoryDef[];
  carAccessoriesCount: number;
  unlockedAccCount: number;
  equippedLabel: string;
  activePreviewId: string | null;
  lockedPreviewReq: CosmeticRequirement | undefined;
  lockedProgress: { current: number; target: number } | null;
  previewGlass: string | null;
  previewRim: string | null;
  previewAccessory: string | null;
  onSelectTab: (next: CustomizeTab) => void;
  onSelectSlot: (slot: AccessorySlot) => void;
  onPreviewGlass: (id: string | null) => void;
  onPreviewRim: (id: string | null) => void;
  onPreviewAccessory: (id: string | null) => void;
  onSelectCosmetic: (carId: CarId, slot: 'glass' | 'rim', value: string | null) => void;
  onSelectAccessory: (carId: CarId, slot: AccessorySlot, value: string | null) => void;
}) {
  const isStockCosmetic = tab === 'glass' ? !hasGlass || equipped.glass == null : equipped.rim == null;
  const isStockActive =
    tab === 'glass'
      ? !hasGlass || (equipped.glass == null && !previewGlass)
      : equipped.rim == null && !previewRim;

  return (
    <div className={`panel ${styles.bottomDock}`}>
      {activePreviewId && lockedPreviewReq && lockedProgress ? (
        <div className={`${styles.statusBar} ${styles.statusLocked}`} role="status">
          <div className={styles.statusRow}>
            <span className={styles.reqText}>
              {describeRequirement(lockedPreviewReq, carSpec.name)}
            </span>
            <span className={styles.reqCount}>
              {lockedProgress.current}/{lockedProgress.target}
            </span>
          </div>
          <div className={styles.progressTrack} aria-hidden="true">
            <div
              className={styles.progressFill}
              style={{
                width: `${Math.min(100, Math.round((lockedProgress.current / Math.max(1, lockedProgress.target)) * 100))}%`,
              }}
            />
          </div>
        </div>
      ) : (
        <div className={styles.statusBar}>
          <div className={styles.statusRow}>
            <span className="label">
              {tab === 'glass'
                ? 'Warna jendela aktif'
                : tab === 'rim'
                  ? 'Velg aktif'
                  : `Aksesori ${activeSlotLabel}`}
            </span>
            <strong>{equippedLabel}</strong>
          </div>
        </div>
      )}

      <div className={styles.dockControlsRow}>
        <div className={styles.tabs} role="tablist" aria-label="Kategori kustomisasi">
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'glass'}
            className={styles.tabBtn}
            data-active={tab === 'glass'}
            onClick={() => onSelectTab('glass')}
            data-nav
          >
            Jendela
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'rim'}
            className={styles.tabBtn}
            data-active={tab === 'rim'}
            onClick={() => onSelectTab('rim')}
            data-nav
          >
            Velg
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'accessories'}
            className={styles.tabBtn}
            data-active={tab === 'accessories'}
            onClick={() => onSelectTab('accessories')}
            data-nav
          >
            Aksesori {unlockedAccCount}/{carAccessoriesCount}
          </button>
        </div>

        {tab === 'accessories' && availableSlots.length > 0 && (
          <div className={styles.slotChips} role="group" aria-label="Slot aksesori">
            {availableSlots.map((slot) => (
              <button
                key={slot.id}
                type="button"
                className={styles.slotChip}
                data-active={activeSlot === slot.id}
                aria-pressed={activeSlot === slot.id}
                onClick={() => onSelectSlot(slot.id)}
                data-nav
              >
                {slot.label}
              </button>
            ))}
          </div>
        )}
      </div>

      <div
        className={styles.itemStrip}
        role="group"
        aria-label={
          tab === 'glass'
            ? 'Pilihan warna jendela'
            : tab === 'rim'
              ? 'Pilihan velg'
              : `Pilihan aksesori ${activeSlotLabel}`
        }
      >
        {tab === 'accessories' ? (
          <>
            <CustomizeItemCard
              active={equippedAccessories[activeSlot] == null && !previewAccessory}
              pressed={equippedAccessories[activeSlot] == null}
              ariaLabel={`Tanpa aksesori ${activeSlotLabel}`}
              onClick={() => {
                onPreviewAccessory(null);
                onSelectAccessory(carId, activeSlot, null);
              }}
              visual={<span className={styles.swatchStock} aria-hidden="true">STD</span>}
              label="Tanpa"
              equipped={equippedAccessories[activeSlot] == null}
            />

            {slotAccessories.map((acc) => {
              const req = acc.cars[carId];
              if (!req) return null;
              const unlocked = isAccessoryUnlocked(carId, acc.id, { carUsage });
              const isEquipped = equippedAccessories[acc.slot] === acc.id;
              const exclusive = isExclusive(acc);
              const reqText = describeRequirement(req, carSpec.name);
              return (
                <CustomizeItemCard
                  key={acc.id}
                  active={isEquipped && !previewAccessory}
                  preview={previewAccessory === acc.id}
                  locked={!unlocked}
                  pressed={isEquipped}
                  ariaLabel={
                    unlocked
                      ? `${acc.label} (${exclusive ? 'Khusus' : 'Umum'})${isEquipped ? ', terpasang' : ''}`
                      : `${acc.label} (${exclusive ? 'Khusus' : 'Umum'}), terkunci, syarat: ${reqText}`
                  }
                  onClick={() => {
                    if (!unlocked) {
                      onPreviewAccessory(acc.id);
                      return;
                    }
                    onPreviewAccessory(null);
                    onSelectAccessory(carId, acc.slot, acc.id);
                  }}
                  visual={
                    <span className={styles.itemBadge} data-exclusive={exclusive}>
                      {exclusive ? 'Khusus' : 'Umum'}
                    </span>
                  }
                  label={acc.label}
                  equipped={isEquipped}
                />
              );
            })}
          </>
        ) : (
          <>
            <CustomizeItemCard
              active={isStockActive}
              pressed={isStockCosmetic}
              ariaLabel={`${tab === 'glass' ? 'Kaca' : 'Velg'} Bawaan`}
              onClick={() => {
                if (tab === 'glass') {
                  onPreviewGlass(null);
                  onSelectCosmetic(carId, 'glass', null);
                } else {
                  onPreviewRim(null);
                  onSelectCosmetic(carId, 'rim', null);
                }
              }}
              visual={<span className={styles.swatchStock} aria-hidden="true">STD</span>}
              label="Bawaan"
              equipped={isStockCosmetic}
            />

            {tab === 'glass'
              ? hasGlass &&
                GLASSES.map((glass) => {
                  const unlocked = isGlassUnlocked(carId, glass.id, { carUsage });
                  const isEquipped = equipped.glass === glass.id;
                  const reqText = describeRequirement(glass.req, carSpec.name);
                  return (
                    <CustomizeItemCard
                      key={glass.id}
                      active={isEquipped && !previewGlass}
                      preview={previewGlass === glass.id}
                      locked={!unlocked}
                      pressed={isEquipped}
                      ariaLabel={
                        unlocked
                          ? `Kaca ${glass.label}${isEquipped ? ', terpasang' : ''}`
                          : `Kaca ${glass.label}, terkunci, syarat: ${reqText}`
                      }
                      onClick={() => {
                        if (!unlocked) {
                          onPreviewGlass(glass.id);
                          return;
                        }
                        onPreviewGlass(null);
                        onSelectCosmetic(carId, 'glass', glass.id);
                      }}
                      visual={
                        <span
                          className={styles.swatchGlass}
                          style={{ background: glass.color }}
                          aria-hidden="true"
                        />
                      }
                      label={glass.label}
                      equipped={isEquipped}
                    />
                  );
                })
              : RIMS.map((rim) => {
                  const unlocked = isRimUnlocked(carId, rim.id, { carUsage });
                  const isEquipped = equipped.rim === rim.id;
                  const reqText = describeRequirement(rim.req, carSpec.name);
                  const rimStyleVars = {
                    background: rim.style === 'spoke' ? '#2e3742' : rim.color,
                    '--rim-color': rim.color,
                  } as CSSProperties;
                  return (
                    <CustomizeItemCard
                      key={rim.id}
                      active={isEquipped && !previewRim}
                      preview={previewRim === rim.id}
                      locked={!unlocked}
                      pressed={isEquipped}
                      ariaLabel={
                        unlocked
                          ? `Velg ${rim.label}${isEquipped ? ', terpasang' : ''}`
                          : `Velg ${rim.label}, terkunci, syarat: ${reqText}`
                      }
                      onClick={() => {
                        if (!unlocked) {
                          onPreviewRim(rim.id);
                          return;
                        }
                        onPreviewRim(null);
                        onSelectCosmetic(carId, 'rim', rim.id);
                      }}
                      visual={
                        <span
                          className={styles.swatchRim}
                          data-style={rim.style}
                          style={rimStyleVars}
                          aria-hidden="true"
                        />
                      }
                      label={rim.label}
                      equipped={isEquipped}
                    />
                  );
                })}
          </>
        )}
      </div>
    </div>
  );
}
