'use client';

import { useEffect, useState } from 'react';
import {
  ACCESSORY_SLOTS,
  accessoriesForCar,
  getAccessory,
  isAccessoryUnlocked,
} from '../../game/data/accessories';
import { CARS, CAR_COLORS, CAR_ORDER, deriveCarRole, getCarPalette } from '../../game/data/cars';
import {
  applyCosmetics,
  carHasGlass,
  getGlass,
  getRim,
} from '../../game/data/cosmetics';
import {
  getUsage,
  requirementProgress,
} from '../../game/garage';
import { isCarUnlocked } from '../../game/progression';
import type { GarageFocus } from '../../game/render3d/garageRoom';
import type { AccessorySlot, CarCosmetics, CarId, CarPalette, CarSpec, CarUsage } from '../../game/types';
import ColorSwatchPicker from '../ColorSwatchPicker';
import GarageHudHeader from '../GarageHudHeader';
import GarageOrbitStage from '../GarageOrbitStage';
import CustomizeBottomDock, { type CustomizeTab } from './customize/CustomizeBottomDock';
import styles from '../garageCustom.module.css';

export default function CustomizeGarageScreen({
  selectedCarId,
  selectedColors,
  cosmetics,
  accessories = {},
  carUsage,
  xp = 0,
  unlocks,
  returnLabel,
  onSelectCar,
  onSelectColor,
  onSelectCosmetic,
  onSelectAccessory,
  onBack,
  onShowcaseChange,
  onFocusChange,
  onOrbit,
}: {
  selectedCarId: CarId;
  selectedColors: Partial<Record<CarId, number>>;
  cosmetics: Partial<Record<CarId, CarCosmetics>>;
  accessories?: Partial<Record<CarId, Partial<Record<AccessorySlot, string>>>>;
  carUsage: Partial<Record<CarId, CarUsage>>;
  xp?: number;
  unlocks?: string[];
  returnLabel: string;
  onSelectCar: (id: CarId) => void;
  onSelectColor?: (carId: CarId, colorIndex: number) => void;
  onSelectCosmetic: (carId: CarId, slot: 'rim' | 'glass', id: string | null) => void;
  onSelectAccessory: (carId: CarId, slot: AccessorySlot, id: string | null) => void;
  onBack: () => void;
  onShowcaseChange?: (showcase: { carId: CarId; palette: CarPalette; number: number }) => void;
  onFocusChange?: (focus: GarageFocus) => void;
  onOrbit?: (deltaYaw: number, deltaPitch: number) => void;
}) {
  const [tab, setTab] = useState<CustomizeTab>('glass');
  const [accSlot, setAccSlot] = useState<AccessorySlot>('roof');
  const [previewGlass, setPreviewGlass] = useState<string | null>(null);
  const [previewRim, setPreviewRim] = useState<string | null>(null);
  const [previewAccessory, setPreviewAccessory] = useState<string | null>(null);

  const unlockedCars = CAR_ORDER.filter((id) => isCarUnlocked(id, { xp, unlocks }));
  const currentIdx = Math.max(0, unlockedCars.indexOf(selectedCarId));
  const carId: CarId = unlockedCars[currentIdx] ?? 'mcqueen';

  const usage = getUsage({ carUsage }, carId);
  const hasGlass = carHasGlass(carId);
  const carAccessories = accessoriesForCar(carId);
  const availableSlots = ACCESSORY_SLOTS.filter((slot) =>
    carAccessories.some((item) => item.slot === slot.id),
  );
  const activeSlot: AccessorySlot = availableSlots.some((s) => s.id === accSlot)
    ? accSlot
    : (availableSlots[0]?.id ?? 'roof');
  const slotAccessories = carAccessories.filter((item) => item.slot === activeSlot);
  const unlockedAccCount = carAccessories.filter((item) =>
    isAccessoryUnlocked(carId, item.id, { carUsage }),
  ).length;

  const baseColorIdx = selectedColors[carId] ?? 0;
  const equipped: CarCosmetics = cosmetics[carId] ?? {};
  const equippedAccessories = accessories[carId] ?? {};
  const previewAccDef = previewAccessory ? getAccessory(previewAccessory) : undefined;
  const previewAccessoryMap: Partial<Record<AccessorySlot, string>> =
    previewAccDef && previewAccDef.cars[carId] != null
      ? { ...equippedAccessories, [previewAccDef.slot]: previewAccDef.id }
      : equippedAccessories;

  const previewCosmetics: CarCosmetics = {
    glass: hasGlass ? (previewGlass ?? equipped.glass) : undefined,
    rim: previewRim ?? equipped.rim,
  };
  const carSpec: CarSpec = {
    ...CARS[carId],
    palette: applyCosmetics(getCarPalette(carId, baseColorIdx), previewCosmetics, previewAccessoryMap),
  };

  useEffect(() => {
    onShowcaseChange?.({
      carId,
      palette: carSpec.palette,
      number: carSpec.number ?? 1,
    });
  }, [carId, carSpec.palette, carSpec.number, onShowcaseChange]);

  useEffect(() => {
    if (tab === 'glass') {
      onFocusChange?.('glass');
    } else if (tab === 'rim') {
      onFocusChange?.('rim');
    } else {
      onFocusChange?.(activeSlot);
    }
  }, [tab, activeSlot, onFocusChange]);

  const clearPreviews = () => {
    setPreviewGlass(null);
    setPreviewRim(null);
    setPreviewAccessory(null);
  };

  const cycleCar = (dir: -1 | 1) => {
    if (unlockedCars.length <= 1) return;
    const nextIdx = (currentIdx + dir + unlockedCars.length) % unlockedCars.length;
    const nextId = unlockedCars[nextIdx];
    if (!nextId) return;
    clearPreviews();
    const nextSlots = ACCESSORY_SLOTS.filter((slot) =>
      accessoriesForCar(nextId).some((item) => item.slot === slot.id),
    );
    if (nextSlots.length > 0 && !nextSlots.some((s) => s.id === activeSlot)) {
      setAccSlot(nextSlots[0].id);
    }
    onSelectCar(nextId);
  };

  const activePreviewId =
    tab === 'glass' ? previewGlass : tab === 'rim' ? previewRim : previewAccessory;
  const lockedPreviewReq =
    tab === 'glass'
      ? (previewGlass ? getGlass(previewGlass)?.req : undefined)
      : tab === 'rim'
        ? (previewRim ? getRim(previewRim)?.req : undefined)
        : (previewAccessory ? getAccessory(previewAccessory)?.cars[carId] : undefined);
  const lockedProgress = lockedPreviewReq ? requirementProgress(lockedPreviewReq, usage) : null;

  const equippedSlotDef = getAccessory(equippedAccessories[activeSlot]);
  const equippedLabel =
    tab === 'glass'
      ? (hasGlass ? (getGlass(equipped.glass)?.label ?? 'Bawaan') : 'Bawaan (tanpa kaca)')
      : tab === 'rim'
        ? (getRim(equipped.rim)?.label ?? 'Bawaan')
        : (equippedSlotDef?.label ?? 'Tanpa');

  const activeSlotLabel =
    ACCESSORY_SLOTS.find((s) => s.id === activeSlot)?.label ?? 'Aksesori';

  return (
    <section
      className={`screen ${styles.hudScreen}`}
      data-menu-scope="active"
      aria-labelledby="customize-heading"
    >
      <GarageOrbitStage
        className={styles.orbitStage}
        label={`Ruangan garasi 3D ${carSpec.name}, geser untuk memutar kamera`}
        onOrbit={onOrbit}
      />

      <div className={styles.hudTop}>
        <GarageHudHeader
          headingId="customize-heading"
          eyebrow={`Garasi · ${carSpec.kind}`}
          title={carSpec.name}
          number={carSpec.number ?? 1}
          role={deriveCarRole(carSpec)}
          backLabel={returnLabel}
          onBack={onBack}
          actions={
            unlockedCars.length > 1 ? (
              <div className={styles.carSwitcher} role="group" aria-label="Ganti mobil">
                <button
                  type="button"
                  className="btn btn-quiet btn-small"
                  onClick={() => cycleCar(-1)}
                  aria-label="Mobil sebelumnya"
                  data-nav
                >
                  &#9664;
                </button>
                <button
                  type="button"
                  className="btn btn-quiet btn-small"
                  onClick={() => cycleCar(1)}
                  aria-label="Mobil berikutnya"
                  data-nav
                >
                  &#9654;
                </button>
              </div>
            ) : undefined
          }
        />

        <aside className={`panel ${styles.hudInfoCard}`} aria-label={`Warna dan statistik ${carSpec.name}`}>
          {onSelectColor && (
            <div className={styles.hudColorBlock}>
              <div className={styles.hudInfoHead}>
                <span className="label">Warna bodi</span>
                <span className="label">
                  {CAR_COLORS[carId][baseColorIdx]?.label ?? CAR_COLORS[carId][0].label}
                </span>
              </div>
              <ColorSwatchPicker
                options={CAR_COLORS[carId]}
                activeIndex={baseColorIdx}
                ariaLabel={`Variasi warna ${carSpec.name}`}
                onSelect={(index) => onSelectColor(carId, index)}
              />
            </div>
          )}

          <div className={styles.usageRow} role="group" aria-label={`Statistik pemakaian ${carSpec.name}`}>
            <div className={styles.usageStat}>
              <span className="label">Balapan</span>
              <strong>{usage.races}</strong>
            </div>
            <div className={styles.usageStat}>
              <span className="label">Putaran</span>
              <strong>{usage.laps}</strong>
            </div>
            <div className={styles.usageStat}>
              <span className="label">Podium</span>
              <strong>{usage.podiums}</strong>
            </div>
          </div>
        </aside>
      </div>

      <CustomizeBottomDock
        carId={carId}
        carSpec={carSpec}
        carUsage={carUsage}
        hasGlass={hasGlass}
        equipped={equipped}
        equippedAccessories={equippedAccessories}
        tab={tab}
        activeSlot={activeSlot}
        activeSlotLabel={activeSlotLabel}
        availableSlots={availableSlots}
        slotAccessories={slotAccessories}
        carAccessoriesCount={carAccessories.length}
        unlockedAccCount={unlockedAccCount}
        equippedLabel={equippedLabel}
        activePreviewId={activePreviewId}
        lockedPreviewReq={lockedPreviewReq}
        lockedProgress={lockedProgress}
        previewGlass={previewGlass}
        previewRim={previewRim}
        previewAccessory={previewAccessory}
        onSelectTab={(nextTab) => {
          setTab(nextTab);
          if (nextTab !== 'glass') setPreviewGlass(null);
          if (nextTab !== 'rim') setPreviewRim(null);
          if (nextTab !== 'accessories') setPreviewAccessory(null);
        }}
        onSelectSlot={(slot) => {
          setAccSlot(slot);
          setPreviewAccessory(null);
        }}
        onPreviewGlass={setPreviewGlass}
        onPreviewRim={setPreviewRim}
        onPreviewAccessory={setPreviewAccessory}
        onSelectCosmetic={onSelectCosmetic}
        onSelectAccessory={onSelectAccessory}
      />
    </section>
  );
}
