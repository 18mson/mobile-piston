'use client';

import { CARS } from '../../../game/data/cars';
import type { CarId } from '../../../game/types';

export default function LobbyCarPills({
  orderedCars,
  selectedCarId,
  carLockLevel,
  onSelectCar,
}: {
  orderedCars: CarId[];
  selectedCarId: CarId;
  carLockLevel?: (carId: CarId) => number | null;
  onSelectCar: (carId: CarId) => void;
}) {
  return (
    <>
      {orderedCars.map((id) => {
        const lockLevel = carLockLevel?.(id) ?? null;
        return (
          <button
            key={id}
            type="button"
            className="btn btn-small"
            data-active={id === selectedCarId}
            disabled={lockLevel != null}
            title={lockLevel != null ? `Terkunci: capai Level ${lockLevel}` : undefined}
            onClick={() => {
              if (lockLevel != null) return;
              onSelectCar(id);
            }}
          >
            {CARS[id].name}
            {lockLevel != null ? ` (Lv ${lockLevel})` : ''}
          </button>
        );
      })}
    </>
  );
}
