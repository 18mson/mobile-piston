'use client';

import { useEffect, useState } from 'react';
import { accessoriesForCar, isAccessoryUnlocked } from '../../game/data/accessories';
import { CARS, CAR_ORDER, deriveCarRole, getCarPalette } from '../../game/data/cars';
import { applyCosmetics } from '../../game/data/cosmetics';
import { carUnlockDef, isCarUnlocked } from '../../game/progression';
import type { AccessorySlot, CarCosmetics, CarId, CarPalette, CarUsage } from '../../game/types';
import { BackIcon, CustomizeIcon } from '../ActionIcons';
import CarThumb from '../CarThumb';
import CarTechSpecs from '../CarTechSpecs';
import GarageOrbitStage from '../GarageOrbitStage';
import StatBars from '../StatBars';
import styles from '../garageCustom.module.css';

export default function GarageCatalogScreen({
  selectedCarId,
  selectedColors = {},
  cosmetics = {},
  accessories = {},
  carUsage,
  xp = 0,
  unlocks,
  returnLabel,
  onOpenCar,
  onBack,
  onShowcaseChange,
  onOrbit,
}: {
  selectedCarId: CarId;
  selectedColors?: Partial<Record<CarId, number>>;
  cosmetics?: Partial<Record<CarId, CarCosmetics>>;
  accessories?: Partial<Record<CarId, Partial<Record<AccessorySlot, string>>>>;
  carUsage: Partial<Record<CarId, CarUsage>>;
  xp?: number;
  unlocks?: string[];
  returnLabel: string;
  onOpenCar: (id: CarId) => void;
  onBack: () => void;
  onShowcaseChange?: (showcase: { carId: CarId; palette: CarPalette; number: number }) => void;
  onOrbit?: (deltaYaw: number, deltaPitch: number) => void;
}) {
  const [focusedId, setFocusedId] = useState<CarId>(selectedCarId);

  const lockLevel = (id: CarId): number | null =>
    isCarUnlocked(id, { xp, unlocks }) ? null : (carUnlockDef(id)?.level ?? null);

  const orderedCars = [...CAR_ORDER].sort((a, b) => {
    const la = lockLevel(a) ?? 0;
    const lb = lockLevel(b) ?? 0;
    if (la === lb) return 0;
    if (la === 0) return -1;
    if (lb === 0) return 1;
    return la - lb;
  });

  const unlockedCount = orderedCars.filter((id) => lockLevel(id) == null).length;
  const shownBase = CARS[focusedId] ?? CARS[selectedCarId];
  const shownNeedLevel = lockLevel(shownBase.id);
  const shownColorIdx = selectedColors[shownBase.id] ?? 0;
  const shownPalette = applyCosmetics(
    getCarPalette(shownBase.id, shownColorIdx),
    cosmetics[shownBase.id],
    accessories[shownBase.id],
  );
  const shownAccs = accessoriesForCar(shownBase.id);
  const shownUnlockedAcc = shownAccs.filter((item) => isAccessoryUnlocked(shownBase.id, item.id, { carUsage })).length;

  useEffect(() => {
    onShowcaseChange?.({
      carId: shownBase.id,
      palette: shownPalette,
      number: shownBase.number ?? 1,
    });
  }, [shownBase.id, shownBase.number, shownPalette, onShowcaseChange]);

  return (
    <section
      className={`screen ${customStylesName()}`}
      data-menu-scope="active"
      aria-labelledby="garage-catalog-heading"
    >
      <GarageOrbitStage
        className={styles.orbitStage}
        label={`Ruangan garasi 3D ${shownBase.name}, geser untuk memutar kamera`}
        onOrbit={onOrbit}
      />

      <div className={styles.hudTop}>
        <div className={styles.hudTopLeft}>
          <div className="screen-heading-row">
            <button
              className="btn btn-quiet btn-icon-only"
              type="button"
              onClick={onBack}
              aria-label={returnLabel}
              title={returnLabel}
              data-nav
              data-gamepad-back
            >
              <BackIcon />
            </button>
            <div>
              <p className="eyebrow">Garasi · {unlockedCount}/{orderedCars.length} Mobil</p>
              <div className={styles.titleLine}>
                <h2 id="garage-catalog-heading">{shownBase.name}</h2>
                <span className="car-number">#{shownBase.number ?? 1}</span>
                <span className="car-stage-role">
                  {shownNeedLevel == null ? deriveCarRole(shownBase) : `Level ${shownNeedLevel}`}
                </span>
              </div>
            </div>
            <button
              className="btn btn-primary btn-icon-only screen-heading-cta"
              type="button"
              disabled={shownNeedLevel != null}
              aria-label={
                shownNeedLevel == null
                  ? `Kustomisasi ${shownBase.name}`
                  : `Kustomisasi terkunci, capai Level ${shownNeedLevel}`
              }
              title={shownNeedLevel == null ? 'Kustomisasi' : `Terbuka di Level ${shownNeedLevel}`}
              onClick={() => {
                if (shownNeedLevel != null) return;
                onOpenCar(shownBase.id);
              }}
              data-nav
            >
              <CustomizeIcon />
            </button>
          </div>
        </div>

        <aside className={`panel ${styles.hudInfoCard}`}>
          <div className={styles.hudInfoHead}>
            <span className="label">{shownBase.kind}</span>
            <span className={styles.catalogCount}>
              {shownUnlockedAcc}/{shownAccs.length} Aksesori
            </span>
          </div>
          <StatBars car={shownBase} compact />
          <CarTechSpecs car={shownBase} />
          <p className="detail-note">
            Pilih mobil di strip bawah untuk pratinjau di ruangan garasi, lalu tekan Kustomisasi.
          </p>
        </aside>
      </div>

      <div className={`panel ${styles.bottomDock}`}>
        <div className={styles.catalogStrip} role="group" aria-label="Semua mobil di Garasi">
          {orderedCars.map((id) => {
            const needLevel = lockLevel(id);
            const unlocked = needLevel == null;
            const base = CARS[id];
            const roleLabel = deriveCarRole(base);
            const carAccs = accessoriesForCar(id);
            const unlockedAcc = carAccs.filter((item) => isAccessoryUnlocked(id, item.id, { carUsage })).length;
            const isFocused = id === shownBase.id;

            return (
              <button
                key={id}
                type="button"
                className={`${styles.catalogCard} ${styles.catalogStripCard}`}
                data-active={unlocked && isFocused}
                data-locked={!unlocked}
                aria-label={
                  unlocked
                    ? `${base.name}, ${roleLabel}, ${unlockedAcc} dari ${carAccs.length} aksesori terbuka`
                    : `${base.name}, terkunci, buka di Level ${needLevel}`
                }
                title={unlocked ? `Pilih / kustomisasi ${base.name}` : `Capai Level ${needLevel} untuk membuka ${base.name}`}
                onClick={() => {
                  setFocusedId(id);
                  if (unlocked && isFocused) {
                    onOpenCar(id);
                  }
                }}
                data-nav
              >
                <div className={styles.catalogCardTop}>
                  <span className="car-number">#{base.number ?? 1}</span>
                  <span className={styles.catalogRole} data-locked={!unlocked}>
                    {unlocked ? roleLabel : `Lv ${needLevel}`}
                  </span>
                </div>

                <div className={styles.catalogThumbWrap}>
                  <CarThumb car={base} number={base.number ?? 1} scale={3} staticView />
                </div>

                <div className={styles.catalogMeta}>
                  <strong>{base.name}</strong>
                  <span className={styles.catalogProgress}>
                    {unlocked ? `${unlockedAcc}/${carAccs.length} Aksesori` : `Terkunci`}
                  </span>
                </div>
              </button>
            );
          })}
        </div>
      </div>
    </section>
  );
}

function customStylesName(): string {
  return styles.hudScreen;
}
