# Euclid's algorithm

What is the largest number that divides both 1071 and 462?

## The idea

Take the smaller number out of the larger as often as it goes. Whatever divides both of them also divides what is left over. So keep the smaller number and the remainder, and begin again.

```mermaid
flowchart LR
  A([two numbers]) --> B[divide the larger by the smaller]
  B --> C{anything left over?}
  C -- yes --> D[keep the smaller and the remainder]
  D --> B
  C -- no --> E([the smaller is the answer])
```

## By hand

| Larger | Smaller | Left over |
|---:|---:|---:|
| 1071 | 462 | 147 |
| 462 | 147 | 21 |
| 147 | 21 | 0 |

The answer is 21.

## In code

```js
function largestCommonDivisor(a, b) {
  while (b !== 0) {
    [a, b] = [b, a % b];
  }
  return a;
}
```

It never needs more than **five steps for each digit** of the smaller number. For two numbers of a hundred digits, that is five hundred steps at most.
