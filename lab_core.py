"""Функции исходной лабораторной, общие для пакетного и интерактивного режимов."""

import numpy as np

HEIGHT = 1.2

def planning(state):
    """По измерениям вычисляет общую тягу и момент наклона."""
    x, z, angle, vx, vz, angle_rate = state
    # Чтобы вернуться по горизонтали, аппарат должен наклониться.
    target_angle = np.clip(np.arctan2(-2.2 * x - 2.4 * vx, 9.81), -0.5, 0.5)
    vertical_accel = 8.0 * (HEIGHT - z) - 4.5 * vz
    thrust = 0.5 * (9.81 + vertical_accel) / max(0.5, np.cos(angle))
    torque = 0.65 * (target_angle - angle) - 0.12 * angle_rate
    return thrust, torque


def control(data, thrust, torque):
    """Сумма тяг удерживает высоту, разница наклоняет корпус."""
    difference = torque / 0.16
    data.ctrl[0] = np.clip((thrust + difference) / 2, 0, 6)
    data.ctrl[1] = np.clip((thrust - difference) / 2, 0, 6)


