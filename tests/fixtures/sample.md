---
title: Sample
tags: [test]
---

# Damped motion in five minutes

Every result here follows from **one equation**, and the same three cases appear each time.

$$
m\,y'' + \gamma\,y' + k\,y = 0
$$

Here $m$ is the mass, $\gamma$ the damping and $k$ the spring constant. Try $y = e^{rt}$ and the equation becomes a quadratic in $r$.

## Three regimes

The sign of $\gamma^2 - 4mk$ decides everything:

1. **Underdamped.** The roots are complex, so the mass oscillates inside a shrinking envelope.
2. **Critically damped.** One repeated root, and the fastest return without overshoot.
3. **Overdamped.** Two real roots, and a slow return.

![[figure-regimes.svg|760]]

> [!note] Why the envelope shrinks
> The real part of the root is $-\gamma/2m$, which is ==always negative== when there is damping.

| Regime | Roots | Motion |
|---|---|---|
| Underdamped | complex pair | decaying oscillation |
| Overdamped | two real | slow return |

```python
def discriminant(m, gamma, k):
    return gamma**2 - 4*m*k
```

### What to remember

The quadratic's discriminant sorts every problem, e.g. a door closer is tuned to the critical case.
