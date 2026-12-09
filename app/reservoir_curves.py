"""Piecewise-linear conversions on the reservoir curves of a saved model."""
from bisect import bisect_left
from dataclasses import dataclass
import math


ELEVATION = "hydro_reservoir_elevation_masl"
VOLUME = "reservoir_volume_hm3"


@dataclass(frozen=True)
class ReservoirCurve:
    levels: tuple[float, ...]
    volumes: tuple[float, ...]

    @classmethod
    def from_points(cls, entity, points):
        levels = tuple(p.get("elevation_masl") for p in points)
        volumes = tuple(p.get("storage_hm3") for p in points)
        if (len(levels) < 2 or any(type(n) not in (int, float) or not math.isfinite(n) for n in (*levels, *volumes))
                or any(a > b for a, b in zip(levels, levels[1:]))
                or any(a >= b for a, b in zip(volumes, volumes[1:]))):
            raise ValueError(f"{entity}: revisa la curva cota-volumen del embalse en el modelo.")
        return cls(levels, volumes)

    def volume(self, level):
        index = bisect_left(self.levels, level)
        if index + 1 < len(self.levels) and self.levels[index] == self.levels[index + 1] == level:
            raise ValueError(f"La cota {level:g} m corresponde a varios volúmenes en la curva.")
        return self._interpolate(level, index, self.levels, self.volumes, "m")

    def elevation(self, volume):
        return self._interpolate(volume, bisect_left(self.volumes, volume), self.volumes, self.levels, "hm³")

    @staticmethod
    def _interpolate(value, index, axis, result, unit):
        if index < len(axis) and axis[index] == value:
            return result[index]
        if index == 0 or index == len(axis):
            raise ValueError(f"El valor {value:g} {unit} está fuera de la curva ({axis[0]:g} a {axis[-1]:g} {unit}).")
        weight = (value - axis[index - 1]) / (axis[index] - axis[index - 1])
        return result[index - 1] + weight * (result[index] - result[index - 1])


def reservoir_curves(document):
    curves = {("component:hydro", n["id"]): n.get("reservoir_curve") for n in document.get("nodes", [])
              if n["type"] == "hydro"}
    curves.update({("hydraulic_node", n["id"]): n.get("curves", {}).get("storage_elevation")
                   for n in document.get("hydraulic_network", {}).get("nodes", []) if n["type"] == "reservoir"})
    return {key: ReservoirCurve.from_points(key[1], points or []) for key, points in curves.items()}
