# Note G

*Ada Lovelace, on the Analytical Engine, 1843, abridged*

It is desirable to guard against the possibility of exaggerated ideas that might arise as to the powers of the Analytical Engine.

## Whatever we know how to order

The Analytical Engine has no pretensions whatever to *originate* anything. It can do whatever we *know how to order it* to perform. It can *follow* analysis; but it has no power of *anticipating* any analytical relations or truths.

We will however sum up for each reader's consideration the chief elements with which the engine works:

1. It performs the four operations of simple arithmetic upon any numbers whatever.
2. It can combine these numbers and these quantities either algebraically or arithmetically, in relations unlimited as to variety, extent, or complexity.
3. It can arbitrarily substitute any formula for any other; effacing the first from the columns on which it is represented, and making the second appear in its stead.

## The Numbers of Bernoulli

We will terminate these Notes by following up in detail the steps through which the engine could compute the Numbers of Bernoulli.

$$
0 = -\frac{1}{2} \cdot \frac{2n-1}{2n+1} + B_1 \cdot \frac{2n}{2} + B_3 \cdot\nobreak \frac{2n(2n-1)(2n-2)}{2 \cdot 3 \cdot 4} + \cdots + B_{2n-1}
$$

We may derive from it the numerical value of every Number of Bernoulli in succession, from the very beginning, ad infinitum.

- **1st Series.** Let $n = 1$, and calculate for this value of $n$. The result is $B_1$.
- **2nd Series.** Let $n = 2$, substituting the value of $B_1$ just obtained. The result is $B_3$.
- **3rd Series.** Let $n = 3$, substituting the values of $B_1$, $B_3$ before obtained. The result is $B_5$.

And so on, to any extent.
