

While linear attention doesn't come from any crazy derivation, I still wanted to make an article on it with information regarding where the operation came from.

For this article, I'm assuming a basic understanding of Transformers \cite{aiayn} and RNNs.

## Softmax Attention

Linear attention \cite{linear_attn} can be derived from several starting points, but since softmax attention is the foundation of transformers, I'll describe how one can get linear attention from softmax attention.

Let $N$ be the sequence dimension for the queries, keys, and values. Note that I do not make the notational difference for the sequence dimension of the keys and values for simplicity. Note that $N$ does not necessarily equal $M$, for example for cross attention (where queries come from the translated/decoding sequence and keys/values come from the original/encoded sequence in to be translated). For simplicity, I will be using $N=M$ and just denote sequence length as $N$.

Let $d_k$ be the key dimension and $d_v$ being the value dimension. I decide to make the notation difference here as for decoder models the distinction can be important (for example with q-k bottlenecks).

Define the following:
$$
Q \in \mathbb{R}^{N, d_k} \qquad K \in \mathbb{R}^{N, d_k} \qquad V \in \mathbb{R}^{N, d_v}
$$

I will denote sequence slices as $K_{1:t} \in \mathbb{R}^{t, d_k} $, which represents the $\left[ 1:t \right]$ slice of the keys up to token $t$, so just the first $t$ tokens in $K$.

For token level operations, define the following:
$$
q_t \in \mathbb{R}^{d_k} \qquad k_t \in \mathbb{R}^{d_k} \qquad v_t \in \mathbb{R}^{d_v}
$$

Causal softmax attention is then defined as the following (omitting the $1/\sqrt{d_k}$ term for simplicity):

$$
\label{mat_sm}
O = \text{Softmax}(Q K^T + M)V = \frac{e^{Q K^T + M}V}{\sum_{s} e^{Q k_s^T + M_s}}
$$

The (causal) token level softmax operation to get the $t$-th output is defined as the following:

$$
o_t = \text{Softmax}(q_t K_{1:t}^T + m_{t,1:t}) V_{1:t}
$$

Should all be stuff you've seen before.




## Problem with softmax attention

The good ol problem of softmax attention is that it is a quadratic operation when training and a linear operation during inference with respect to the sequence length, $N$.

### Training {#training}

When training, we deal with the full matrices, $Q, K, \text{and} \ V$. Let's just look at the numerator:

$$
e^{Q K^T} V
$$

Due to the $e$, we must first compute $A = e^{Q K^T} \in \mathbb{R}^{N, N}$ first then compute the output $O = A V \in \mathbb{R}^{N, d_v}$.

Naively, The A matrix requires $\bigo(N^2)$ FLOPs and memory to store and compute. While flash attention \cite{flash_attn} makes this operation much faster and memory efficient as we don't have to allocate construct the entire intermediate attention matrix at once, the operation is still quadratic in FLOPs as there is no getting around doing the actual matmul.

### Inference

During (causal) inference, we deal with token level operations.

$$
\label{inf_attn}
o_t = e^{q_t K_{1:t}^T} V_{1:t} = \sum_{s=1}^t e^{q_t k_s^T} v_s
$$

If we currently have a sequence of $t$ tokens and we want to generate the next token, $t+1$, we need to compute \ref{inf_attn}, which utilizes only the $t$-th query and all keys and values $<=t$.

If $X$ is our input sequence with $X_{1:t}$ being the sequence of the first $t$ tokens, then one way to do this computation is to pass $X_{1:t}$ through all attention layers, computing $Q_{1:t}, K_{1:t}$ and $V_{1:t}$ at each attention layer using the matrix equation \ref{mat_sm}.

While we can pass all $t$ tokens through every layer, it is a bit wasteful and we can utilize the causality of the model to our advantage. Since each token $x_t$ only depends on its past, then future tokens cannot effect past tokens. As such, we can compute the keys and values once and then store them in what is known as a $KV$ cache.

There are two stages to inference: **prefill** and **decode**. To describe how they work, I will split an arbitrary sequence, $X \in \mathbb{R}^{N}$ into two sequences, $X^P$ for prefill and $X_G$ for decode/generate. The initial sequence or prompt $X^P$ is of length $T_P$ and the sequence we want to generate $X^G$ of length $T_G$ where $N = T_P + T_G$. As an example, $X_P$ could be an initial prompt "What is 1+1" and $X^G$ would be something like "The answer is 2." which is what the model generates given $X^P$. Though $X^P$ can be any prefix and $X^G$ can be any continuation of that prefix.

The **prefill** stage takes an initial sequence and does what we already know in \ref{training} by using equation \ref{mat_sm}. Let's start with $X^P$, our "prompt". We want to pass $X^P$ into our model to produce our first prediction $X^G_1$ (which might be the word "The"). Since we don't have any cached keys and values, we need to recompute the keys and values for all tokens in the prompt $X^P$. To do this, we do a normal forward pass through the model, storing all keys and values as we pass $X_P$ through the layers. Let's call the keys and values we cached $K_{1:T_P}$ and $V_{1:T_P}$ since this is the first $T_P$ tokens of our sequence. Additionally, we can get our prediction for $X^G_1$ by taking the prediction from the final token in $X^P$ (and discarding the rest of the predictions from tokens $X^P_{1:T_{P-1}}$). This is known as the prefill stage as it requires "prefilling" the $KV$ cache with all tokens.

Now that we have our first prediction $X^G_1$ and our KV cache is now filled with the first $T_P$ tokens from our prompt, we can now generate the next token $X^G_2$. This is where we utilize the causal structure to our advantage. We pass only the token $X^G_1$ through the model and use the token-level equation \ref{inf_attn}. This is called the **decode** stage of generation. To put this into steps, we do the following:
1. Compute $q^G_1, k^G_1, v^G_1$
2. Concat $k^G_1$ and $v^G_1$ to the $KV$ cache, growing each by 1 element, resulting in $K_{1:T_P+1}$ and $V_{1:T_P+1}$
3. Using the updated KV cache, $K_{1:T_P+1}$ and $V_{1:T_P+1}$, we calculate the output using the token level equation \ref{inf_attn}.

After all layers, we now have out next token probabilities for token $X^G_2$. We repeat steps 1-3 for each next token generated, using and updating the $KV$ cache as we go.

The attention output is mathematically equivalent to doing a pass with all tokens due to the $KV$ cache we constructed in the prefill stage. We continue the decode process for all tokens in $X^G$. We can generate  $X^G_3$ by passing the $X^G_2$ we just generated as well as the updated KV cache $K_{1:T_P+1}$ and $V_{1:T_P+1}$, which we updated in the first decode pass.

## Ok but what is the problem?

As we generate more and more tokens, our $KV$ cache increases. The $KV$ cache is linear in memory with respect to the total sequence length $N$ as we append a new $k_t$ and $v_t$ to our $KV$ cache for each token in our sequence. For short sequences, the memory isn't much of a problem, but for long sequences, we start running into memory problems.

If we have $H$ heads of dim $d_k = d_v = d_h$ each and $L$ layers, the total $KV$ cache memory footprint in BF16 is

$$
4NHLd_h = (2 \text{ for K and V}) * (N \text{ tokens}) * (H \text{ heads per layer}) * (L \text{ layers}) * d_h * (2 \text{ bytes})
$$

So we have a problem in that our $KV$ cache grows linearly with respect to the sequence length and computational cost/time grows quadratically during training. What if we could design an architecture that is more efficient than softmax attention? In particular, it would be nice if we could design an architecture that is linear during training and constant during inference, reducing the complexity by a factor of $N$.



## Linear Attention {#linear_attn}

The idea behind linear attention is pretty simple. Since the problem is the exponential function $\text{exp}(q, k)$, can we replace it with a different function?

Let's replace the exponential function with a [kernel function](https://en.wikipedia.org/wiki/Kernel_method#Mathematics:_the_kernel_trick). That is, a function $\phi(q, k) = \psi(q) \psi(k)^T$. We can then make the replacement $\exp(q, k) \rightarrow \phi(q, k) = \psi(q) \psi(k)^T$.

What do we use for $\phi(\cdot)$? Because the denominator exists to normalize our row sums to add up to 1, we don't want any terms to be negative. Try optimizing a neural network with a row-wise sum normalization with positive and negative values and your model will die. Why does this happen? Let's think of the pathological case when the row-wise sum results in a zero or close to a zero, even if the squared sum of the terms is rather large. We thus have division by zero or a small number leading to a NaN or a very large number. 

For example, let's look at normalization with $x = \begin{pmatrix} 0.1 & 0.2 & 0.3 & -0.59999 \end{pmatrix}$. If we use a function that allows negatives, $\phi(x) = x$, we have a simple sum for our normalization, and we end up with $\frac{x}{\sum x} = \begin{pmatrix} 9986.4385 &  19972.8770 &  29959.3164 & -59917.6328 \end{pmatrix}$, which will result in unstable dynamics for our model. If we instead use a function that is nonnegative, such as $\phi(x) = ReLU(x)$, then we have $\frac{ReLU(x)}{\sum ReLU(x)} = \begin{pmatrix} 0.16 & 0.33 & 0.5 & 0 \end{pmatrix}$, which results in values that will not kill our model. (Side note: ReLU can have all zeros which could also be problematic as the denominator is 0 but this is a special case that can be handled).


So we want a kernel function that outputs values that are $>=0$ (note that without the denominator, we can have negative values. Mamba allows this freedom). The original linear attention paper \cite{linear_attn} uses $\psi(\cdot) = \text{elu}(\cdot) + 1$. Another popular option is $\psi(\cdot) = \text{ReLU}(\cdot)$

:::note Exponential kernel function
We have equality $\exp(q, k) = \phi(q, k)$ when $\psi(x)$ is the vector function:

$$
\label{exp_ker_fn}
\psi(x) = \begin{pmatrix}
1 \\
x \\
\frac{x^{\otimes 2}}{\sqrt{2!}} \\
\frac{x^{\otimes 3}}{\sqrt{3!}} \\
...
\end{pmatrix}
$$

It maps $x$ to the infinite-dimensional vector shown above. Because $\psi$ maps to an infinite dimensional space with finite norm, is also a map to a [Hilbert space](https://en.wikipedia.org/wiki/Hilbert_space).

The derivation of the above comes from the Taylor expansion of $\exp(z)$ if we let $z = qk^T$.

$$
\begin{aligned}
\exp(z) &= \sum_{n=0}^\infty \frac{z^n}{n!} \\
&= 1 + z + \frac{z^2}{2!} + \frac{z^3}{3!} + ... \\
&= 1 + qk^T + \frac{(qk^T)^2}{2!} + \frac{(qk^T)^3}{3!} + ...
\end{aligned}
$$

We then use the identity $(qk^T)^n = q^{\otimes n} (k^{\otimes n})^T$ where $x^{\otimes n}$ is the n-th [order self kronecker product](https://en.wikipedia.org/wiki/Kronecker_product) which can be thought of as taking n-1 outer products of x with itself and then flattening the vector. For example, let x = $\begin{pmatrix} x_1 \\ x_2 \end{pmatrix}$. Then $x^{\otimes n} = \begin{pmatrix} x_1 \\ x_2 \end{pmatrix} \otimes \begin{pmatrix} x_1 \\ x_2 \end{pmatrix} = \begin{pmatrix} x_1^2 \\ x_1 x_2 \\ x_2 x_1 \\ x_2^2 \end{pmatrix}$

Continuing the derivation:

$$
1 + qk^T + \frac{(qk^T)^2}{2!} + \frac{(qk^T)^3}{3!} + ... \\
= 1 + qk^T + \frac{q^{\otimes 2} (k^{\otimes 2})^T}{2!} + \frac{q^{\otimes 3} (k^{\otimes 3})^T}{3!} + ... \\
= 1 + qk^T + \frac{q^{\otimes 2}}{\sqrt{2!}} \frac{(k^{\otimes 2})^T}{\sqrt{2!}} + \frac{q^{\otimes 3}}{\sqrt{3!}} \frac{(k^{\otimes 3})^T}{\sqrt{3!}} + ... \\
$$

The final equation takes on the form of an inner product:

$$
1 + qk^T + \frac{q^{\otimes 2}}{\sqrt{2!}} \frac{(k^{\otimes 2})^T}{\sqrt{2!}} + \frac{q^{\otimes 3}}{\sqrt{3!}} \frac{(k^{\otimes 3})^T}{\sqrt{3!}} + ... \\
= \begin{pmatrix} 1 \\ q \\ \frac{q^{\otimes 2}}{\sqrt{2!}} \\ \frac{q^{\otimes 3}}{\sqrt{3!}} \end{pmatrix} \cdot \begin{pmatrix} 1 \\ k \\ \frac{k^{\otimes 2}}{\sqrt{2!}} \\ \frac{k^{\otimes 3}}{\sqrt{3!}} \end{pmatrix}^T
$$

I wrote a paper about this in my undergrad \cite{expr_of_sm_attn}. It was certainly a fun paper to write but certainly not very influential.

:::

Making the replacement, we get the following (omitting the mask):

$$
O = \frac{\exp(Q, K) V}{\sum_s \exp(Q, K)} \rightarrow \frac{\phi(Q, K) V}{\sum_s \phi(Q, K)} = \frac{\psi(Q) \psi(K)^T V}{\sum_s \psi(Q) \psi(K)^T}
$$

Due to matrix multiplication being associative, this substitution allows us to choose how we perform the multiplication. Let's just look at the numerator for now (equation \ref{lin_num}). I'll talk about the denominator after the numerator. We can either choose to do the $Q K^T$ product first as in the left equation (what we normally do for softmax attention) or we can do the $K^T V$ product first as in the right equation.

$$
\label{lin_num}
\left[ \psi(Q) \psi(K)^T \right] V = \psi(Q) \left[ \psi(K)^T V \right]
$$

(left) If we do the $A = Q K^T$ product first then the $A V$ product, this is roughly $2N^2d$ FLOPs which is $\bigo(N^2d)$, so no better than softmax, still quadratic in the sequence length.

(right) If we do the $R = K^T V$ product first then the $Q R$ product, this is roughly $2Nd^2$ FLOPs which is $\bigo(Nd^2)$. This complexity is much better than softmax! The FLOPs now increase linearly with the sequence length. However the dimension term is now quadratic. Note that this is not the model dimension, which can get quite large. Rather, this is the head dimension. $\bigo(N d_H^2)$ is more accurate than the above, though you usually see the head part omitted. For any reasonable transformer, we have head dimensions of 64, 128, or maybe at most 256 while sequence lengths can get up to hundreds of thousands or millions. So the added $d$ factor to the complexity really much to worry about, unless you have a gigahead transformer for some reason.


### Denominator

We have to add back the denominator. Though adding the denominator isn't much of a problem. In this case, we have the following:

$$
O = \frac{\psi(Q) \psi(K)^T V}{\sum_s \psi(Q) \psi(K_s)^T}
$$

:::note
Why do we have to add the denominator? One argument is so that we follow the original attention design and simply make the $\exp \rightarrow \phi$ replacement. However that argument is lame.

The real reason we want the denominator is so we can keep the magnitude of the attention matrix rows at a reasonable value. Let $a_t \in \mathbb{R}^N$ be the $t$-th row of our attention matrix, representing the attention scores for the $t$-th token and let $V \in \mathbb{R}^{N, d}$ be the values with $v_i \in \mathbb{R}^N$ denoting the $i$-th slice of the values along the dimension. If the magnitude of the $t$-th attention row is $||a_t||_2^2 = \sum_{s=1}^N a_s^2$ and the magnitude of the $i$-th dimension in the values is $||v_i||_2^2 = \sum_{s=1}^N v_{s,i}^2$ then the resulting inner product $o_{t,i} = a_t v_i = ||a_t|| \ ||v_i|| \cos \theta$, which is the $i$-th dimension of the output, $o_{t,i} \in \mathbb{R}$.

Obviously we can see that a large magnitude of $a_t$ results in a massive value for all dimensions. As such, we want to keep this magnitude small. Thus the desire for the denominator, which keeps the magnitude small as the length grows. 

One note is that we can use other types of normalization. For example, we can instead normalize the output

$$
O = \text{Normalize}(\psi(Q) \psi(K)^T V)
$$

Where normalize can be something like $L2$ normalization or RMSNorm. For example, Mamba \cite{mamba} uses RMSNorm. What matters is we have normalization, not that we have something that looks exactly like softmax. Same argument goes for softmax. We could also use $L2$ normalization. Softmax is just a nice operation because of the $\exp$ and norm, not because it's a probability distribution.

:::

Let's convert this to a token-level operation.

$$
o_t = \frac{\psi(q_t) \left[ \psi(K)^T V \right]}{\psi(q_t) \psi(K)^T} = \frac{\sum_s \psi(q_t) \left[ \psi(k_s)^T v_s \right]}{\sum_s \psi(q_t) \psi(k_s)^T}
$$

Notice that the queries can be moved outside the summation as they do not depend on the summation index at all.

$$
o_t = \frac{\sum_s \psi(q_t) \left[ \psi(k_s)^T v_s \right]}{\sum_s \psi(q_t) \psi(k_s)^T} = \frac{\psi(q_t) \sum_s \psi(k_s)^T v_s }{ \psi(q_t)\sum_s \psi(k_s)^T} 
$$

This leaves us with two summations over the sequence length. The numerator is a sum of $\psi(k_s)^T v_s \in \mathbb{R}^{d_k, d_v}$ and the denominator is a sum of $\psi(k_s)^T \in \mathbb{R}^{d_k}$. We can move this back to the matrix operation for completeness.

$$
\label{bi_attn}
O = \frac{\psi(Q) \sum_s \psi(k_s)^T v_s }{ \psi(Q)\sum_s \psi(k_s)^T} \in \mathbb{R}^{N, d_v}
$$

Thus, for the denominator, unlike softmax attention where we have to compute the $\exp(QK^T) \in \mathbb{R}^{N, N}$ product, then do a summation over the rows of the $A$ matrix, we just do a summation over the sequence dimension of $K \in \mathbb{R}^{N, d_k}$. So both the numerator and denominator are efficient to compute.





## Bidirectional training of linear attention

Let's talk about training linear attention, without the mask for simplicity. One would run into this case for example when training diffusion transformers or encoder models like BERT.

Training bidirectionally is quite simple. Just use Equation \ref{bi_attn} for each attention layer. We thus have a linear operation for each attention layer instead of a quadratic operation.







## Causal training of linear attention {#causal_training_of_lin_attn}

Causal training requires us to add the mask back. Let's add it back:

$$
\label{causal_lin}
O = \frac{\left[ \psi(Q) \psi(K)^T \odot M \right] V}{\ \sum_s \left[ \psi(Q) \psi(K)^T \odot M \right]}
$$

There are a few things you may notice here. The first being that we multiply the mask instead of adding add, like we did in softmax attention. In softmax attention, we add a max of $-\infty$ and $0$ to the pre-exp matrix: $\exp(Q K^T + M)$. The exponential effectively zeros anything with a $-\infty$ in the position and does nothing to anything with a $0$.


$$
\exp\left(
\begin{pmatrix}
q_1 k_1^T &  q_1 k_2^T & \cdots & q_1 k_N^T \\
q_2 k_1^T &  q_2 k_2^T & \cdots & q_2 k_N^T \\
\vdots & \vdots & \ddots & \vdots \\
q_N k_1^T &  q_N k_2^T & \cdots & q_N k_N^T \\
\end{pmatrix}
+
\begin{pmatrix}
0 & -\infty & \cdots & -\infty \\
0 & 0 & \cdots & -\infty \\
\vdots & \vdots & \ddots & \vdots \\
0 & 0 & \cdots & 0 \\
\end{pmatrix}
\right)
=
\begin{pmatrix}
e^{q_1 k_1^T} & 0 & \cdots & 0 \\
e^{q_2 k_1^T} & e^{q_2 k_2^T} & \cdots & 0 \\
\vdots & \vdots & \ddots & \vdots \\
e^{q_N k_1^T} & e^{q_N k_2^T} & \cdots & e^{q_N k_N^T} \\
\end{pmatrix}
$$

Equivalently, we could use a multiplicative mask of zeros and ones outside the exponential function, which zeros any positions with a 0 and keeps anything with a 1.

$$
\begin{pmatrix}
e^{q_1 k_1^T} & e^{q_1 k_2^T} & \cdots & e^{q_1 k_N^T} \\
e^{q_2 k_1^T} & e^{q_2 k_2^T} & \cdots & e^{q_2 k_N^T} \\
\vdots & \vdots & \ddots & \vdots \\
e^{q_N k_1^T} & e^{q_N k_2^T} & \cdots & e^{q_N k_N^T} \\
\end{pmatrix}
\odot
\begin{pmatrix}
1 & 0 & \cdots & 0 \\
1 & 1 & \cdots & 0 \\
\vdots & \vdots & \ddots & \vdots \\
1 & 1 & \cdots & 1 \\
\end{pmatrix}
=
\begin{pmatrix}
e^{q_1 k_1^T} & 0 & \cdots & 0 \\
e^{q_2 k_1^T} & e^{q_2 k_2^T} & \cdots & 0 \\
\vdots & \vdots & \ddots & \vdots \\
e^{q_N k_1^T} & e^{q_N k_2^T} & \cdots & e^{q_N k_N^T} \\
\end{pmatrix}
$$

Softmax uses an additive mask because it is much more numerically stable when we are using the position-wise exponential function. For example, torch and other frameworks map $-\infty$ to zero in the softmax function, which is better than computing values we would never use, which could be large an unbounded, which could lead to Nans or infs.

The second thing you may notice is it is we don't actually have a way to do the trick we did in bidirectional attention as in equation \ref{bi_attn}. We cannot simply move the queries outside of the sum because of the mask. So now we are left at where we started. 

This implies causal attention must be trained using the same method as softmax attention: first compute the $QK^T$ inner product, the apply the mask (for softmax attention we would also apply exp), normalize, then apply the values.

All hope is not lost. I will not talk about it in this article, but I likely will talk about it in a future article. What we can do is develop a blockwise kernel, which does allow us to (kind of) get around the mask and make the resulting computation linear during training. I'll leave it at this very high level "trust me bro" as any further description wouldn't do the algorithm justice unless I made another article explaining the entire algorithm. However, if you are curious, look into the Structured State Space Duality (SSD) algorithm in the Mamba 2 paper \cite{mamba2}. In particular section 6 - A Hardware-Efficient Algorithm for SSD Models.




## Causal inference of linear attention {#linear_attn_is_an_rnn}

While training with a mask is annoying, inference is not (well at least if you don't ask anyone trying to get high MFU during inference). Let's revisit the masked, causal linear attention equation \ref{causal_lin}, except let's look at it at the token level.

$$
o_t = \frac{\left[ \psi(q_t) \psi(K)^T \odot m_t \right] V}{\ \sum \left[ \psi(q_t) \psi(K)^T \odot m_t \right]} = \frac{\sum_{s=1}^N \left[\psi(q_t) \psi(k_s)^T \odot m_{t,s} \right] v_s}{\ \sum_{s=1}^N \left[ \psi(q_t) \psi(k_s)^T \right] \odot m_{t,s} }
$$

Our mask $m_{t,s}$ (with $t$ indexing rows and $s$ indexing cols) is a scalar that is either 0 or 1. The causal mask is defined as $m_{t, s} = \begin{cases} 1 & t >= s \\ 0 & t < s \end{cases}$. Our summations go from the first token, $s=1$ to the last token $s=N$, however in causal attention the mask zeros out all positions where $s>t$ and does nothing to positions where $s <= t$. As such, we can equivalently replace the summations with summations from 1 to $t$ and remove the mask. This gives us equation \ref{lin_inf}.

$$
\label{lin_inf}
o_t = \frac{\sum_{s=1}^t \psi(q_t) \psi(k_s)^T v_s}{\ \sum_{s=1}^t \psi(q_t) \psi(k_s)^T }
$$

This equation is great as it looks similar to the bidirectional case, just with summations from $1$ to $t$ rather than summations from $1$ to $N$. This means we can move the queries outside the summation, resulting in equation \ref{lin_inf_eff}.

$$
\label{lin_inf_eff}
o_t = \frac{\psi(q_t) \sum_{s=1}^t \psi(k_s)^T v_s}{\ \psi(q_t) \sum_{s=1}^t \psi(k_s)^T }
$$


### Linear attention is an RNN

To show where the efficiency of equation \ref{lin_inf_eff} comes from, let's remove the denominator for a second.

$$
\label{lin_inf_eff_num}
o_t = \psi(q_t) \sum_{s=1}^t \psi(k_s)^T v_s
$$

If we look at the summation, we see it is the sum of all keys and value. This equation look peculiarly like a recurrent neural network. In particular, we can see equation \ref{lin_inf_eff_num} is obviously a recurrent neural network by defining the following:

$$
\qquad H_t = \sum_{s=1}^t \psi(k_s)^T v_s = H_{t-1} + \psi(k_t)^T v_t \in \mathbb{R}^{d_k, d_v} \\
o_t = \psi(q_t) H_t \in \mathbb{R}^{d_v}
$$

The righter most side of the $H_t$ equality is the recurrent equation. This is one of the simplest RNNs we could come up with. The update rule is simply take the outer product of the keys and values for the current token $\psi(k_s)^T v_s$ and add this to the hidden state.

![Linear attention as an RNN diagram](/blogs/images/linear_attention/lin_attn_rnn.svg)



Now let's take a look at the denominator:

$$
\label{lin_inf_eff_den}
N_t = \psi(q_t) \sum_{s=1}^t \psi(k_s)^T
$$

This equation also has a very similar form to that of an RNN, one similar to the numerator, just without the values. Let's break it up and define the recurrent relation as we did before.

$$
\qquad H_t = \sum_{s=1}^t \psi(k_s)^T = H_{t-1} + \psi(k_t)^T \in \mathbb{R}^{d_k} \\
N_t = \psi(q_t) H_t \in \mathbb{R}
$$

This equation is also very simple. The hidden state is just the summation of all keys. For each token, we take the previous hidden state and add the key $\psi(k_t)$ to that hidden state.

Now let's put both the numerator and denominator together to get our final equations for linear attention

$$
\qquad H^\uparrow_t = H^\uparrow_{t-1} + \psi(k_t)^T v_t \in \mathbb{R}^{d_k, d_v} \\
\qquad H^\downarrow_t = H^\downarrow_{t-1} + \psi(k_t)^T \in \mathbb{R}^{d_k} \\
o_t = \frac{\psi(q_t) H^\uparrow_t}{\psi(q_t) H^\downarrow_t} \in \mathbb{R}^{d_v}
$$

We see that we have two RNNs that are updated via an additive update rule and an output rule as an outer product and normalization.


### Causal linear at attention inference time

Let's summarize what causal linear attention is doing. Basically we have two recurrent neural networks $H^\uparrow_t \in \mathbb{R}^{d_k, d_v}$ is our numerator RNN, storing all outer products of our keys and $H^\downarrow_t \in \mathbb{R}^{d_k}$ is our denominator RNN storing the summation of the keys. We then "observe" the numerator and denominator via the query projection and divide the two to get our final result.

When we are decoding token by token, we retain the two hidden states $H^\uparrow_t$ and $H^\downarrow_t$ instead of storing a $KV$ cache. In particular, we store two hidden state for each head. Let's set $d_k = d_v = d_h$. For BF16, this brings us to a total memory size of

$$
H^\uparrow_{mem} = 2HLd_h^2 = 2HLd_kd_v = (H \text{ heads per layer}) * (L \text{ layers}) * d_k * d_v * (2 \text{ bytes}) \\
H^\downarrow_{mem} = 2HLd_h = 2HLd_k = (H \text{ heads per layer}) * (L \text{ layers}) * d_k * (2 \text{ bytes}) \\
\text{total mem} = 2HL(d_h^2 + d_h) = H^\uparrow_{mem} + H^\downarrow_{mem}
$$

Recall that the total KV cache memory was $4NHLd_h$. Comparing the two, linear attention approximately has a factor of $N$ removed and a factor of $d_h$ added. As such, the KV cache grows with the sequence length ($N$) whereas since linear attention is an RNN, it is constant in size no matter how large the sequence length gets. Linear attention just updates the allocated hidden state at each step.

The inference algorithm for linear attention might look something like the following for a single head. This is easily generalizable for multiple heads.

\begin{code}{python}
# x_t is our attention input at timestep t of shape (d)
# Hn_t is our numerator hidden state of shape (d_k, d_v)
# Hd_t is our denominator hidden state of shape (d_k)
# W_Q is of shape (d, d_k)
# W_K is of shape (d, d_k)
# W_V is of shape (d, d_v)
# W_O is of shape (d_v, d)

# QKV proj
# q of shape (d_k)
# k of shape (d_k)
# v of shape (d_v)
q_t, k_t, v_t = x_t @ W_Q, x_t @ W_K, x_t @ W_V

# Apply activation function such as phi = elu + 1
q_t = elu(q_t) + 1
k_t = elu(k_t) + 1

# Update numerator hidden state
Hn_t = Hn_t + k_t[:, None] * v_t[None, :]

# Update denominator hidden state
Hd_t = Hd_t + k_t

# Compute normalized output
o_t = (q_t @ Hn_t) / (q_t @ Hd_t)

# Output proj
y_t = o_t @ W_O
\end{code}


:::note Softmax as an RNN
One way we can view softmax is as an RNN of infinite size or an infinite number of RNNs on increasing size if we replace $\psi$ with the kernel function \ref{exp_ker_fn}. This was something I looked into in a paper \cite{expr_of_sm_attn}. If we view it this way, we can clearly see that linear attention is a sort of linear approximation to softmax attention, at least the numerator is.

Another way we can view softmax as an RNN is if we look at it through the $KV$ cache. One can view the update rule of softmax as follows:

$$
H_{1:t}^K = [H_{1:t-1}^K; k_t] \in \mathbb{R}^{t, d_k} \\
H_{1:t}^V = [H_{1:t-1}^V; v_t] \in \mathbb{R}^{t, d_v} \\
o_t = softmax\left(q_t H_{1:t}^K \right) H_{1:t}^V \in \mathbb{R}^{d_v}
$$

Viewing softmax attention this way shows us that the update rule for softmax attention is very different than the update rule for linear attention, despite linear attention being derived from softmax attention. Softmax attention uses a concatenation update rule whereas linear attention uses an additive update rule. Additionally, softmax has a softmax output rule whereas linear attention has a simple normalized query projection. Though, in a way softmax is a sort of "normalized query projection".

I personally like the view of linear attention as a sort of linear approximation of softmax attention more than the concatenation view but that might just be me.

:::



## Downsides to linear attention

I have been mostly hyping up linear attention but it is not without its faults. Unfortunately, there is no free lunch and without the exp nonlinearity, we end up with a model that is worse than softmax attention in terms of accuracy.

This is where Mamba \ref{mamba}, Gated DeltaNet \ref{gdn}, etc. come into play. They basically improve the update rule to make the method more expressive. Interestingly softmax attention is still an additive RNN (if we look at it in terms of the kernel function \ref{exp_ker_fn}) so these architectures take on a new form all together to make linear attention more comparable to softmax attention.

Additionally, one would expect a finite hidden state to be able to store less information than having a $KV$ cache. Indeed this is another fault of linear attention, making it worse than softmax attention at long context problems. This is another area GDN, Mamba, and other methods also attempt to improve.




## Fast weights

One can view linear attention is a form of "fast weights" \cite{fast_weights}. "Fast weights" are a way to construct a weight matrix on the fly, during inference, whereas "slow weights" are weights we update during training and are fixed during inference.

Let's looks at the linear attention equation in recurrent form again.

$$
o_t = \psi(q_t) \sum_{s=1}^t \psi(k_s)^T v_s = \psi(q_t) W_t
$$

If I replace the summation with $W_t$ we see that we have a vector, $q_t \in \mathbb{R}^{d_k}$ and a matrix $W_t \in \mathbb{R}^{d_k, d_v}$. In this form, it is pretty obvious that we are constructing a "dynamic weight matrix", $W_t$, where the weight matrix is updated each step using projections of the token encoding, $x_t$ as opposed to being updated via gradient descent.





```bib
@aiayn Attention Is All You Need - https://arxiv.org/abs/1706.03762

@linear_attn Transformers are RNNs: Fast Autoregressive Transformers with Linear Attention - https://arxiv.org/abs/2006.16236.

@flash_attn FlashAttention: Fast and Memory-Efficient Exact Attention with IO-Awareness - https://arxiv.org/abs/2205.14135

@expr_of_sm_attn On the Expressiveness of Softmax Attention: A Recurrent Neural Network Perspective - https://arxiv.org/abs/2507.23632

@mamba Mamba: Linear-Time Sequence Modeling with Selective State Spaces - https://arxiv.org/abs/2312.00752

@mamba2 Transformers are SSMs: Generalized Models and Efficient Algorithms Through Structured State Space Duality - https://arxiv.org/abs/2405.21060

@gdn Gated Delta Networks: Improving Mamba2 with Delta Rule - https://arxiv.org/abs/2412.06464

@fast_weights Using Fast Weights to Deblur Old Memories - https://ni.cmu.edu/~plaut/papers/abstracts/HintonPlaut87CogSciConf.fastWeights.html
```