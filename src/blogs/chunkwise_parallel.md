

This article talks about the chunkwise parallel algorithm, which is used for training linear attention models. If you don't know about linear attention, check out [an article I made about it](https://gmongaras.me/blog/linear_attn/), or some other article.



## Linear attention during training

Recall the matrix view of bidirectional/noncausal linear attention is given by the following (without the denominator and $Q$, $K$ nonlinearities for simplicity):

$$
O = Q \left[ K^T V \right] = Q B
$$

With $Q \in \mathbb{R}^{N, d_k}$, $K \in \mathbb{R}^{N, d_k}$, $V \in \mathbb{R}^{N, d_v}$, $O \in \mathbb{R}^{N, d_v}$. We can see that this operation is trivial to perform in a linear way by taking the $B = K^T V$ product first, then the $Q B$ product. Both products are of complexity $\bigo(N d_k d_v)$, thus being linear in the sequence length.

However when we add the mask for causal linear attention, we run into a problem.

$$
\label{parallel_method}
O = \left[ Q K^T \odot M \right] V = A V
$$

$M \in \mathbb{R}^{N, N}$ is our multiplicative mask of ones on the lower triangular and diag and zeros in the upper triangular part of the matrix. Unfortunately, the causal mask prevents us from rearranging the order of matmuls we perform, requiring us to (in the naive case) compute $A = \left[ Q K^T \odot M \right]$ first, then the $A V$ product, which are operations of complexity $\bigo(N^2 d_k)$ and $\bigo(N^2 d_v)$ respectively. This operation is now quadratic and no better than softmax attention. We thus lose the nice linearity property during training.

While this result is not ideal, there is still hope. The chunkwise parallel algorithm comes to the rescue.



## Chunkwise algorithm idea

The chunkwise algorithm for linear attention was introduced in Transformer Quality in Linear Time \cite{tqilt}, RetNet \cite{retnet}, and Mamba 2 (called SSD or Structured State Space Duality) \cite{mamba2}. The idea comes from the fact that we can represent linear attention as a linear RNN.

One can think of two sides of linear attention algorithms. One method, which I will call the "parallel" method, is computing everything in parallel using equation \ref{parallel_method}, like softmax attention. This method is fast and utilizes the GPU well, but it is memory inefficient. In the naive algorithm, memory usage is quadratic and it also requires us to do $\bigo(N^2)$ operations, so it is not ideal.

The other method, which I will call the "recurrent method", basically runs a for loop over time and performs the update rule one step at a time. This method is slow, but memory efficient and does not compute redundant terms. It is linear in memory and in time, however it does not utilize the GPU effectively and is thus very very slow. So also not ideal. 

Chunkwise can be thought of as a method in the middle of these two: doing a for loop over blocks. Within each block we do the "parallel method" and between blocks we do the "recurrent method". It is kind of the best of both worlds as it utilizes the GPU while not doing much redundant computation and keeping memory usage low.

:::note Parallel method redundancy
Just to show the redundancy, let's take a look at the attention $A$ matrix.

$$
A = \begin{pmatrix}
q_1 k_1^T & 0 & \cdots & 0\\
q_2 k_1^T & q_2 k_2^T & \cdots & 0\\
\vdots & \vdots & \ddots & \vdots \\
q_N k_1^T & q_N k_2^T & \cdots & q_N k_N^T \\
\end{pmatrix}
$$

Then multiply by the values.

$$
AV = \begin{pmatrix}
q_1 k_1^T V_1  + 0 + \cdots + 0\\
q_2 k_1^T V_1  + q_2 k_2^T V_2 + \cdots + 0\\
\vdots \\
q_N k_1^T V_1 + q_N k_2^T V_2 + \cdots + q_N k_N^T V_N\\
\end{pmatrix}
\newline
= \begin{pmatrix}
q_1 \left[ k_1^T V_1  + 0 + \cdots + 0 \right]\\
q_2 \left[ k_1^T V_1  + k_2^T V_2 + \cdots + 0 \right] \\
\vdots \\
q_N \left[ k_1^T V_1 + k_2^T V_2 + \cdots + k_N^T V_N \right]\\
\end{pmatrix}
$$

If we first compute $A$ then multiply by the values, we can see there is a lot of redundancy. The $k_1^T v_1$ term is being computed $N$ times!
:::

If you look at the attention matrix, then the picture I have in my head for the chunkwise method is we iterate down the diagonal in a blockwise manner, updating the recurrent state and outputs. We don't construct the entire A matrix, just the parts on the diag (unlike softmax attention which must compute the entire matrix).

![Chunkwise diagonal diagram](/blogs/images/chunkwise_parallel/chunkwise_linear_diag.png)

If you look at this diagram from the top down in chunks, for each chunk you first compute the output for that chunk, utilizing the tokens within said chunk, as well as the hidden state summarizing the previous chunks. Then update the hidden state to include the tokens for that chunk, thus summarizing the tokens up to the current chunk for usage by the next chunks. If this doesn't make much sense, that's ok as I'm actually going to talk about how this all works below.




## Why do we care about blocks?

We want to come up with a block-wise algorithm because GPUs operate on blocks of data, which are processed in parallel. I'll explain what I mean by this a little, however this explanation is by no means meant to be comprehensive. It's meant only to give an idea for why you would want a blockwise algorithm. Feel free to skip if you already know all about GPUs.

A CPU typically has somewhere on the order of 10 threads whereas a GPU has somewhere on the order of 10000 to 100000 threads. This is because a GPU is designed to do a lot of small arithmetic operations while a CPU is designed to handle a few larger processes.

At a high level, GPUs are designed to run a primitive of "thread blocks" in parallel (which are further split into warps, something I'm not going to go into). Each thread block is composed of many threads (up to 1,024 for H100s). Computation units called SM (Streaming Multiprocessor) contain multiple cores and are assigned thread blocks. As such, thread blocks are processed in parallel among the SMs, with threads within the thread block running in parallel.

Because GPUs operate on a thread block level, algorithms that run on the GPU are designed to operate in a block-wise manner. Let's take the idea of a simple matrix multiplication with $A \in \mathbb{R}^{n, l}$, $B \in \mathbb{R}^{l, m}$, $C \in \mathbb{R}^{n, m}$.

$$
\shape{C}{n, m} = \shape{A}{n, l}\shape{B}{l, m}
$$

We can do this computation with a triple for loop over each dimension:

\begin{code}{python}
C = torch.zeros(n, m)
for i in range(0, n):
    for j in range(0, m):
        for k in range(0, l):
            C[i, j] += A[i, k]*B[k, j]
\end{code}

Obviously this is slow and doesn't utilize the GPU at all. Now what if we split each loop into blocks with `blk_sz` being the size of each thread block?

\begin{code}{python}
C = torch.zeros(n, m)
num_blocks_n = math.ceil(n / blk_sz)
num_blocks_m = math.ceil(m / blk_sz)
num_blocks_l = math.ceil(l / blk_sz)
for i in range(0, num_blocks_n):
    for j in range(0, num_blocks_m):
        for k in range(0, num_blocks_l):
            for ib in range(0, blk_sz):
                for jb in range(0, blk_sz):
                    for kb in range(0, blk_sz):
                        i_ = i*blk_sz + ib
                        j_ = j*blk_sz + jb
                        k_ = k*blk_sz + kb
                        C[i_, j_] += A[i_, k_]*B[k_, j_]
\end{code}

Arguably this is just a worse way of writing the loop we had before. However, if we were to put this on a GPU, the inner three loops would be computed in parallel within a thread block (side note: work is distributed among threads and warps and if the inner dim is too large, we iterate and accumulate over it in blocks). We would end up with something like the following.

\begin{code}{python}
C = torch.zeros(n, m)
num_blocks_n = math.ceil(n / blk_sz)
num_blocks_m = math.ceil(m / blk_sz)
num_blocks_l = math.ceil(l / blk_sz)
for i in range(0, num_blocks_n):
    for j in range(0, num_blocks_m):
        for k in range(0, num_blocks_l):
            # This part would be done by a single
            # thread block on the GPU. I am showing
            # it in torch for simplicity.
            i_lo, i_hi = i*blk_sz, (i+1)*blk_sz
            j_lo, j_hi = j*blk_sz, (j+1)*blk_sz
            k_lo, k_hi = k*blk_sz, (k+1)*blk_sz
            C[i_lo:i_hi, j_lo:j_hi] += A[i_lo:i_hi, k_lo:k_hi]@B[k_lo:k_hi, j_lo:j_hi]
\end{code}

Note that I have a bunch of for loops above. In reality, the loops are run in parallel as multiple thread blocks are computed in parallel. So parallelism within the block and parallelism among the blocks.

Below is a slopimation GPT created for the loop above. It gives the general idea for a blockwise matmul computation.

```video
/blogs/images/chunkwise_parallel/chunkwise_parallel_anim.mp4
```

:::note Triton example
If curious, below is a basic Triton example of the triple loop above.

```python
import math
import torch
import triton
import triton.language as tl

DEVICE = "cuda:0"
BLOCK_SIZE = 64


@triton.jit
def matmul_kernel(
        A_ptr, B_ptr,
        C_ptr,
        n, m, l,
        num_blocks_l,
        BLOCK_SIZE: tl.constexpr
    ):
    # The code here is being executed by a thread
    # block within the kernel call.

    # Program id tells us which block we are
    # in and, thus, which part of the matmul
    # we should compute.
    # These two values correspond to the
    # i and j indices within our for loops.
    # The axes follow the grid we setup.
    i = tl.program_id(axis=0)
    j = tl.program_id(axis=1)

    # Lo and hi indices we are working on
    i_lo, i_hi = i*BLOCK_SIZE, (i+1)*BLOCK_SIZE
    j_lo, j_hi = j*BLOCK_SIZE, (j+1)*BLOCK_SIZE
    i_range = i_lo+tl.arange(0, BLOCK_SIZE)
    j_range = j_lo+tl.arange(0, BLOCK_SIZE)

    # Buffer to store the accumulation of
    # the intermediate result l loop matmuls.
    # This matrix is typically stored in registers
    # across threads within the thread block,
    # avoiding repeatidly reading and writing to
    # global memory, which is slow.
    C_buf = tl.zeros(
        (BLOCK_SIZE, BLOCK_SIZE),
        dtype=tl.float32
    )

    # Iter over the inner dimension, l
    for k in tl.range(0, num_blocks_l):
        k_lo, k_hi = k*BLOCK_SIZE, (k+1)*BLOCK_SIZE
        k_range = k_lo+tl.arange(0, BLOCK_SIZE)

        # Load in the A and B blocks this iter
        # is working on. Note that A, B, and C
        # are pointers, not torch tensors.
        # Below just creates a bunch of indices
        # for the tensor block we want to load.
        A_blk = tl.load(
            A_ptr
            + (i_range*l)[:, None]
            + k_range[None, :]
        )
        B_blk = tl.load(
            B_ptr
            + (k_range*m)[:, None]
            + j_range[None, :]
        )

        # Do the block matmul
        # Note you should not use ieee in practice
        # as it's much slower than tf32 and the
        # accuracy you gain usually doesn't help.
        C_blk = tl.dot(
            A_blk,
            B_blk,
            input_precision="ieee"
        )

        # Add to partial buffer
        C_buf += C_blk

    # Save C output block to HBM
    tl.store(
        C_ptr
        + (i_range*m)[:, None]
        + j_range[None, :],
        C_buf
    )

def matmul(
        A: torch.Tensor, 
        B: torch.Tensor,
    ):
    n, l = A.shape
    l, m = B.shape
    # Output tensor to accumulate partial sums
    C = torch.empty(
        n, m,
        dtype=A.dtype,
        device=A.device
    )

    # Number of blocks over each axis
    num_blocks_n = math.ceil(n / BLOCK_SIZE)
    num_blocks_m = math.ceil(m / BLOCK_SIZE)
    num_blocks_l = math.ceil(l / BLOCK_SIZE)

    # 2 dimensional grid. The axis is over
    # n and the second is over m. We will
    # iterate over k within each thread block,
    # so that we don't worry about parallel
    # thread blocks adding to the same buffer,
    # leading to race conditions.
    grid = (num_blocks_n, num_blocks_m, 1)

    # Call the triton kernel
    matmul_kernel[grid](
        A, B, 
        C,
        n, m, l,
        num_blocks_l,
        BLOCK_SIZE
    )

    return C


torch.manual_seed(0)
n = 1024
m = 2048
l = 512
A = torch.randn(n, l, device=DEVICE)*0.5
B = torch.randn(l, m, device=DEVICE)*0.5
C_torch = A@B
C_triton = matmul(A, B)
print(f"Max diff: {torch.max(torch.abs(C_torch - C_triton))}")

```

:::


With all that said, we want a blockwise algorithm so we can run our model on a GPU efficiently. One can imagine a blockwise loop over time would be much more efficient than a for loop over time. The reason being we effectively compute `blk_sz` number of tokens in parallel with the blockwise loop, which actually utilizes the GPU hardware.


## Chunkwise linear attention algorithm

I have yapped enough about why we want a chunkwise algorithm. Let's actually create said algorithm. Fortunately, the algorithm is pretty simple and is likely the first one you would think of if I asked you to come up with a chunkwise linear attention algorithm

Let's start with the recurrent form of linear attention with $H_t \in \mathbb{R}^{d_k, d_v}$, $k_t \in \mathbb{R}^{d_k}$, $v_t \in \mathbb{R}^{d_v}$, $q_t \in \mathbb{R}^{d_k}$, and $o_t \in \mathbb{R}^{d_v}$.

$$
\label{recur_upd}
\shape{H_{t}}{d_k, d_v} = \shape{H_{t-1}}{d_k, d_v} + \shape{k_t^T}{d_k, 1} \shape{v_t}{1, d_v}
$$
$$
\label{recur_out}
\shape{o_t}{d_v} = \shape{q_t}{d_k} \shape{H_t}{d_k, d_v}
$$

This recurrence assumes we start at hidden state $H_{t-1}$ and we want to update to $H_t$, thus updating from step $t-1 \rightarrow t$. What if we instead wanted to update from step $t-1$ to step $t+B$ for some number of steps $B$. $B$ is our block size, for example, $B$ could be 64? By expanding the recurrence, it is not hard to see running equation \ref{recur_upd} $B$ times is the same as a summation of key-value outer products from step $t$ to step $t+B$, summarized in equation \ref{recur_upd_par}

$$
\label{recur_upd_par}
H_{t+B} = H_t + \sum_{s={t+1}}^{t+B} k_s^T v_s
$$

Alternatively, we can express this equation as a matrix multiplication. If $K_{t:t+B} \in \mathbb{R}^{B, d_k}$ and $V_{t:t+B} \in \mathbb{R}^{B, d_v}$ are blocks of keys and values from $t$ to $t+B$, then we can take the dot product over the block dimension, resulting in the same blockwise update rule, but using a matmul instead of a summation. This update rule is efficient on a GPU as GPUs are fast at doing dot products.

$$
\label{recur_upd_par_blk}
H_{t+B} = H_t + K_{t:t+B}^T V_{t:t+B}
$$

Now we want to do the same blockwise formulation for the output. For the output, we use the "parallel method" and compute $B$ outputs, like we did with attention. Using equation \ref{recur_upd_par_blk}, we get

$$
\begin{aligned}
o_{t+B} &= q_{t+B} H_{t+B} \newline
        &= q_{t+B} \left[ H_t + K_{t:t+B}^T V_{t:t+B} \right] \newline
        &= \underbrace{q_{t+B} H_t}_{\text{Product with past}} + \underbrace{q_{t+B} K_{t:t+B}^T V_{t:t+B}}_{\text{Product within block}}
\end{aligned}
$$

There are two parts to this equation, The first term is a multiplication of the $(t+B)$-th query with the hidden state before the block. You can think of this term as multiplying the query with all past keys and values (s $\lt t$). The second term multiplies the query by all the keys and values within this block ($t \le s \le t+B$). Adding the two together gives us the product of the query with all keys and values up to position $t+B$ ($s \le t+B$).

We desire an equation where we get all $B$ outputs from position $t$ to position $t+B$, not just one. To do this, we can simply convert the queries to blockwise queries $Q_{t:t+B} \in \mathbb{R}^{B, d_k}$, just like we did with the keys and values.

$$
O_{t:t+B}= Q_{t:t+B} H_t + Q_{t:t+B} K_{t:t+B}^T V_{t:t+B}
$$

One may see a big problem. The first term is fine but the second term now leaks future KVs into past outputs! It's no longer causal! Not to worry as this is where we add the mask, essentially changing the right side of the equation to the "parallel method" in equation \ref{parallel_method} (with $M \in \mathbb{R}^{B, B}$). Our blockwise output rule becomes

$$
\shape{O_{t:t+B}}{B, d_v} = \shape{Q_{t:t+B}}{B, d_k} \shape{H_t}{d_k, d_v} + \left[ \shape{Q_{t:t+B}}{B, d_k} \shape{K_{t:t+B}^T}{d_k, B} \odot \shape{M}{B, B} \right] \shape{V_{t:t+B}}{B, d_v}
$$


Note that we are only constructing a $B \times B$ matrix, not an $N \times N$ matrix. We have a little redundancy, but it's worth it as this algorithm actually utilizes the GPU hardware.

We now have two blockwise equations we can effectively write GPU code for! The algorithm will iterate over the sequence length in blocks of size $B$, computing the output, then updating the hidden state.

$$
O_{t:t+B} = Q_{t:t+B} H_t + \left[ Q_{t:t+B} K_{t:t+B}^T \odot M \right] V_{t:t+B} \newline
H_{t+B} = H_t + K_{t:t+B}^T V_{t:t+B}
$$



### Complexity Analysis

Let's take a look at the complexity of our final equations.

The hidden state equation has a matmul between a $(B, d_k)$ matrix and $(B, d_v)$ matrix, which is $\bigo(Bd_kd_v)$. The addition is $\bigo(d_k, d_v)$ making the hidden state update rule $\bigo(Bd_kd_v)$. If $N$ is the sequence length, then we run this update rule a total of $N/B$ times, resulting in a total complexity of $\bigo(Nd_kd_v)$, thus linear in complexity.

The output update rule follows similar logic.

- Right term: The $Q, K$ product is a matmul between a $(B, d_k)$ matrix and $(B, d_k)$ matrix, resulting in $\bigo(B^2 d_k)$ complexity. The scalar-wise masking is $\bigo(B^2)$ complexity. The final matmul between the attention matrix and the values is a matmul between a $(B, B)$ matrix and $(B, d_v)$ matrix, which is of complexity $\bigo(B^2 d_v)$. Thus the right hand side is of complexity $\bigo(B^2 (d_k + d_v))$ 
- Left term: The left term is a matmul between the queries, of shape $(B, d_k)$ and hidden state, of shape $(d_k, d_v)$, which is of complexity $\bigo(B d_k d_v)$.

Adding the two terms in $\bigo(B d_v)$. The resulting complexity is thus $\bigo(B d_k d_v + B^2 (d_k + d_v))$ for one block. Over the entire sequence, the output rule complexity is $\bigo(N d_k d_v + NB (d_k + d_v))$

Adding the two sides together, we get a final complexity of $\bigo(N d_k d_v + NB (d_k + d_v)) \approx \bigo(Nd^2 + NBd)$. Thus the complexity of this algorithm is linear in the sequence length and quadratic in the dimension, which matches the big O complexity of bidirectional linear attention.


## Triton implementation

I wrote a Triton kernel for this in case you are curious to see what the forward and backward pass look like. Is it optimized? No. However I think it gives the idea of how this would be implemented in practice. Note that I simplified the kernel to only act on a single head and a single sequence. In practice, you would have a grid dimension over the batch dim (or cu_seqlens) and over the head dim. For simplicity I assume contiguous tensors and that all three axes are divisible by the block dimension.

:::note Developing slop kernels
As of the time I am writing this article, the current way I develop research kernels is by implementing a torch reference, then implementing a triton forward by hand. I can usually get these two parts done fairly quick. Since the backward is annoying, I just have a model implement the backward pass and tell it to make sure the grads match the torch reference, which is a very verifiable task. I haven't had any problems with this method, though obviously the kernels are not going to be great. They are however good enough for research code if I want to quickly test an idea out.

The kernel below was all written by hand. Deriving the grads is always a good exercise and is really easy for linear attention.
:::

```python
import torch
import triton
import triton.language as tl


DEVICE = "cuda:0"
torch_to_triton_dtype = {
    torch.bfloat16: tl.bfloat16,
    torch.float16: tl.float16,
    torch.float32: tl.float32
}


@triton.jit
def _attn_fwd_inner(
        desc_o, hidden_state,
        desc_q, desc_k, desc_v,
        seq_len, 
        head_dim: tl.constexpr,
        dtype: tl.constexpr,
        BLOCK_SIZE: tl.constexpr
    ):

    # Loop over blocks. Compute output and 
    # update hidden state for each block.
    for start_n in tl.range(0, seq_len, BLOCK_SIZE):
        # Sequence position offsets for this block
        offs_n = start_n + tl.arange(0, BLOCK_SIZE)
        
        # Mask so we don't go over the sequence length
        mask = (offs_n < seq_len)

        # Load q, k and v
        # (B, d)
        blk_ptr = (offs_n*head_dim)[:, None] + tl.arange(0, head_dim)[None, :]
        q = tl.load(desc_q + blk_ptr, mask=mask[:, None], other=0.0)
        k = tl.load(desc_k + blk_ptr, mask=mask[:, None], other=0.0)
        v = tl.load(desc_v + blk_ptr, mask=mask[:, None], other=0.0)

        ## Compute outputs for this step
        # Off diag - hidden state proj form all past hidden states
        # q @ H
        # (B, d) (d, d) -> (B, d)
        out = tl.dot(
            q.to(tl.float32),
            hidden_state
        )
        
        # On diag - Compute masted attn matrix
        # [q @ k^T * M] @ V
        # [(B, d) (d, B)] (B, d) -> (B, d)
        c_mask = tl.arange(0, BLOCK_SIZE)[:, None] >= tl.arange(0, BLOCK_SIZE)[None, :]
        out += tl.dot(
            tl.where(
                c_mask,
                tl.dot(
                    q.to(out.dtype),
                    k.T.to(out.dtype),
                ),
                0.0,
            ),
            v.to(out.dtype)
        )

        # Store outputs
        blk_ptr = (offs_n*head_dim)[:, None] + tl.arange(0, head_dim)[None, :]
        tl.store(desc_o + blk_ptr, out.to(dtype), mask=mask[:, None])


        ## Updating the hidden state
        # Update the hidden state via outer product sum
        # k^T @ v
        # (d, B) (B, d) -> (d, d)
        hidden_state += tl.dot(
            k.T.to(tl.float32),
            v.to(tl.float32)
        )



@triton.jit
def _attn_fwd(
        desc_q, desc_k, desc_v, desc_o,
        seq_len,
        head_dim: tl.constexpr,  #
        BLOCK_SIZE: tl.constexpr,  #
        dtype: tl.constexpr, #
    ):
    # Hidden state accumulator
    hidden_state = tl.zeros([head_dim, head_dim], dtype=tl.float32)
    
    _attn_fwd_inner(
        desc_o, hidden_state,
        desc_q, desc_k, desc_v,
        seq_len,
        head_dim,
        dtype,
        BLOCK_SIZE,
    )

















@triton.jit
def _attn_bwd_q_inner(
        desc_do, desc_k, desc_v,
        hidden_state, desc_dq,
        seq_len,
        head_dim: tl.constexpr,
        dtype: tl.constexpr,
        BLOCK_SIZE: tl.constexpr,
    ):
    # Loop over blocks. Compute dq grad and
    # update hidden state for each block.
    for start_n in tl.range(0, seq_len, BLOCK_SIZE):
        # Sequence position offsets for this block
        offs_n = start_n + tl.arange(0, BLOCK_SIZE)
        
        # Mask so we don't go over the sequence length
        mask = (offs_n < seq_len)

        # Load do, k and v
        # (B, d)
        blk_ptr = (offs_n*head_dim)[:, None] + tl.arange(0, head_dim)[None, :]
        do = tl.load(desc_do + blk_ptr, mask=mask[:, None], other=0.0)
        k = tl.load(desc_k + blk_ptr, mask=mask[:, None], other=0.0)
        v = tl.load(desc_v + blk_ptr, mask=mask[:, None], other=0.0)

        ## Compute grad for this step
        # Off diag - hidden state proj form all past hidden states
        # do @ H
        # (B, d) (d, d) -> (B, d)
        out = tl.dot(
            do.to(tl.float32),
            hidden_state
        )
        
        # On diag - Compute masked attn matrix
        # [do @ v^T * M] @ K
        # [(B, d) (d, B)] (B, d) -> (B, d)
        c_mask = tl.arange(0, BLOCK_SIZE)[:, None] >= tl.arange(0, BLOCK_SIZE)[None, :]
        out += tl.dot(
            tl.where(
                c_mask,
                tl.dot(
                    do.to(out.dtype),
                    v.T.to(out.dtype),
                ),
                0.0,
            ),
            k.to(out.dtype)
        )

        # Store grad outputs
        blk_ptr = (offs_n*head_dim)[:, None] + tl.arange(0, head_dim)[None, :]
        tl.store(desc_dq + blk_ptr, out.to(dtype), mask=mask[:, None])


        ## Updating the hidden state
        # Update the hidden state via outer product sum
        # v^T @ k
        # (d, B) (B, d) -> (d, d)
        hidden_state += tl.dot(
            v.T.to(tl.float32),
            k.to(tl.float32)
        )
    


@triton.jit
def _attn_bwd_q(
        desc_k, desc_v, desc_do,
        desc_dq,
        seq_len,
        head_dim: tl.constexpr,
        BLOCK_SIZE: tl.constexpr,
        dtype: tl.constexpr,
    ):
    # Hidden state accumulator
    hidden_state = tl.zeros([head_dim, head_dim], dtype=tl.float32)
    
    _attn_bwd_q_inner(
        desc_do, desc_k, desc_v,
        hidden_state, desc_dq,
        seq_len,
        head_dim,
        dtype,
        BLOCK_SIZE,
    )

@triton.jit
def _attn_bwd_kv_inner(
        desc_do, desc_q, desc_k, desc_v,
        hidden_state, desc_dk, desc_dv,
        seq_len,
        head_dim: tl.constexpr,
        dtype: tl.constexpr,
        BLOCK_SIZE: tl.constexpr,
    ):
    # Loop over blocks. Compute dk and kv grad and
    # update hidden state for each block.
    # For keys and values, we do this in reverse
    # and the hidden state is instead q @ do
    for start_n in tl.range(seq_len-BLOCK_SIZE, -BLOCK_SIZE, -BLOCK_SIZE):
        # Sequence position offsets for this block
        offs_n = start_n + tl.arange(0, BLOCK_SIZE)
        
        # Mask so we don't go out of sequence boundaries
        mask = (offs_n < seq_len) & (offs_n >= 0)

        # Load do, q, k and v
        # (B, d)
        blk_ptr = (offs_n*head_dim)[:, None] + tl.arange(0, head_dim)[None, :]
        do = tl.load(desc_do + blk_ptr, mask=mask[:, None], other=0.0)
        q = tl.load(desc_q + blk_ptr, mask=mask[:, None], other=0.0)
        k = tl.load(desc_k + blk_ptr, mask=mask[:, None], other=0.0)
        v = tl.load(desc_v + blk_ptr, mask=mask[:, None], other=0.0)

        ## Compute grads for this step
        # Off diag - hidden state proj form all past hidden states
        # v @ H^T
        # (B, d) (d, d) -> (B, d)
        dk_out = tl.dot(v.to(tl.float32), hidden_state.T)
        # k @ H
        dv_out = tl.dot(k.to(tl.float32), hidden_state)
        
        # On diag - Compute masked attn matrix
        # [v @ do^T * M] @ Q
        # [(B, d) (d, B)] (B, d) -> (B, d)
        c_mask = tl.arange(0, BLOCK_SIZE)[:, None] >= tl.arange(0, BLOCK_SIZE)[None, :]
        dk_out += tl.dot(
            tl.where(
                c_mask.T,
                tl.dot(
                    v.to(dk_out.dtype),
                    do.T.to(dk_out.dtype),
                ),
                0.0,
            ),
            q.to(dk_out.dtype)
        )
        # [k @ q^T * M] @ do
        dv_out += tl.dot(
            tl.where(
                c_mask.T,
                tl.dot(
                    k.to(dv_out.dtype),
                    q.T.to(dv_out.dtype),
                ),
                0.0,
            ),
            do.to(dv_out.dtype)
        )

        # Store grad outputs
        blk_ptr = (offs_n*head_dim)[:, None] + tl.arange(0, head_dim)[None, :]
        tl.store(desc_dk + blk_ptr, dk_out.to(dtype), mask=mask[:, None])
        tl.store(desc_dv + blk_ptr, dv_out.to(dtype), mask=mask[:, None])


        ## Updating the hidden state
        # Update the hidden state via outer product sum
        # q^T @ do
        # (d, B) (B, d) -> (d, d)
        hidden_state += tl.dot(
            q.T.to(tl.float32),
            do.to(tl.float32)
        )
    


@triton.jit
def _attn_bwd_kv(
        desc_q, desc_k, desc_v, desc_do,
        desc_dk, desc_dv,
        seq_len,
        head_dim: tl.constexpr,
        BLOCK_SIZE: tl.constexpr,
        dtype: tl.constexpr,
    ):
    # Hidden state accumulator
    hidden_state = tl.zeros([head_dim, head_dim], dtype=tl.float32)
    
    _attn_bwd_kv_inner(
        desc_do, desc_q, desc_k, desc_v,
        hidden_state, desc_dk, desc_dv,
        seq_len,
        head_dim,
        dtype,
        BLOCK_SIZE,
    )









class _attention(torch.autograd.Function):
    @staticmethod
    def forward(
            ctx, 
            q,
            k,
            v,
        ):
        q = q.contiguous()
        k = k.contiguous()
        v = v.contiguous()

        # Make sure q, k, and v are (N, d_h)
        assert len(q.shape) == len(k.shape) == len(v.shape) == 2
        
        # Shape constraints
        head_dim_q, head_dim_k = q.shape[1], k.shape[1]
        head_dim_v = v.shape[1]
        seq_len = q.shape[0]
        assert head_dim_q == head_dim_k
        assert head_dim_k in {16, 32, 64, 128, 256}
        assert q.shape[0] == k.shape[0] == v.shape[0]

        # Convert torch dtype to triton dtype
        assert q.dtype in torch_to_triton_dtype
        TRITON_DTYPE = torch_to_triton_dtype[q.dtype]
        
        # Block size
        BLOCK_SIZE = 64
        
        # Initialize output tensor
        o = torch.empty_like(q)

        # Grid has no dimensions since this only
        # deals with a single sequence. If we had multiple
        # sequences and multiple heads, we might created a 
        # grid like (H, num_seqs, 1)
        grid = (1, 1, 1)
        _attn_fwd[grid](
            q, k, v, o,
            seq_len=seq_len,
            head_dim=head_dim_k,
            BLOCK_SIZE=BLOCK_SIZE,
            dtype=TRITON_DTYPE,
        )

        # Save tensors and metadata for bwd pass
        ctx.save_for_backward(q, k, v)
        ctx.seq_len = seq_len
        ctx.head_dim = head_dim_k
        ctx.BLOCK_SIZE = BLOCK_SIZE
        
        return o

    @staticmethod
    def backward(ctx, do):
        # Get cached forward tensors
        q, k, v = ctx.saved_tensors
        seq_len = ctx.seq_len
        head_dim = ctx.head_dim
        q = q.contiguous()
        k = k.contiguous()
        v = v.contiguous()
        do = do.contiguous()

        # Doesn't have to be the same across
        # kernel launches
        BLOCK_SIZE = 64
        
        # Get grad stream dtype
        assert do.dtype in torch_to_triton_dtype
        TORCH_DTYPE = do.dtype
        TRITON_DTYPE = torch_to_triton_dtype[TORCH_DTYPE]
        
        # Cast to dtype
        q = q.to(TORCH_DTYPE)
        k = k.to(TORCH_DTYPE)
        v = v.to(TORCH_DTYPE)
        
        # Create output grad tensors
        dq = torch.empty_like(q)
        dk = torch.empty_like(k)
        dv = torch.empty_like(v)
        
        # q backward pass (forward in time)
        grid = (1, 1, 1)
        _attn_bwd_q[grid](
            k, v, do,
            dq,
            seq_len=seq_len,
            head_dim=head_dim,
            BLOCK_SIZE=BLOCK_SIZE,
            dtype=TRITON_DTYPE,
        )

        # k, v backward pass (backward in time)
        grid = (1, 1, 1)
        _attn_bwd_kv[grid](
            q, k, v, do,
            dk, dv,
            seq_len=seq_len,
            head_dim=head_dim,
            BLOCK_SIZE=BLOCK_SIZE,
            dtype=TRITON_DTYPE,
        )

        return (
            dq,
            dk,
            dv,
            None,
            None
        )
    
    





def test_op(seq_len, head_dim, do_bwd=False):
    device = "cuda:0"
    dtype = torch.bfloat16

    # Random QKV
    generator = torch.Generator(device=device)
    generator.manual_seed(123)
    Q = torch.empty(
        seq_len, head_dim,
        dtype=dtype,
        device=device,
    ).normal_(mean=0.0, std=0.1, generator=generator).requires_grad_()
    K = torch.empty(
        seq_len, head_dim,
        dtype=dtype,
        device=device,
    ).normal_(mean=0.0, std=0.1, generator=generator).requires_grad_()
    V = torch.empty(
        seq_len, head_dim,
        dtype=dtype,
        device=device,
    ).normal_(mean=0.0, std=0.1, generator=generator).requires_grad_()

    # Torch reference
    mask = torch.tril(
        torch.ones(
            seq_len, seq_len,
            device=Q.device,
            dtype=Q.dtype
        )
    ).bool()
    ref_out = torch.where(
        mask,
        Q @ K.mT,
        0.0
    ) @ V
    
    # Reference backward
    if do_bwd:
        dout = torch.randn_like(Q)
        ref_out.backward(dout)
        ref_dQ, Q.grad = Q.grad.clone(), None
        ref_dK, K.grad = K.grad.clone(), None
        ref_dV, V.grad = V.grad.clone(), None
        
    
    # Triton forward
    tri_out = _attention.apply(
        Q,
        K,
        V,
    ).to(dtype)
    
    # Fwd only
    if not do_bwd:
        atol = 1e-1
        torch.testing.assert_close(tri_out, ref_out, atol=atol, rtol=0)
        return
    
    # Triton backward
    tri_out.backward(dout)
    tri_dQ, Q.grad = Q.grad.clone(), None
    tri_dK, K.grad = K.grad.clone(), None
    tri_dV, V.grad = V.grad.clone(), None
    torch.testing.assert_close(tri_out, ref_out, atol=1e-1, rtol=0)
    rtol = 1e-1
    torch.testing.assert_close(tri_dQ, ref_dQ, atol=1e-1, rtol=rtol)
    torch.testing.assert_close(tri_dK, ref_dK, atol=1e-1, rtol=rtol)
    torch.testing.assert_close(tri_dV, ref_dV, atol=1e-1, rtol=rtol)


if __name__ == "__main__":
    test_op(
        seq_len=4096,
        head_dim=128,
        do_bwd=True,
    )
```


## What about Denominator?

I removed the denominator for simplicity. If we add it back, we basically have to keep an extra hidden state of size $(d_k)$. Below are the update rule equations and output rule if we add the denominator.

$$
A = Q_{t:t+B} K_{t:t+B}^T \odot M \newline
O_{t:t+B} = \frac{Q_{t:t+B} H^{\uparrow}_t + A V_{t:t+B}}{Q_{t:t+B} H^{\downarrow}_t + A \mathbbm{1}_B } \in \mathbb{R}^{B, d_v} \newline
H^{\uparrow}_{t+B} = H^{\uparrow}_t + K_{t:t+B}^T V_{t:t+B} \in \mathbb{R}^{d_k, d_v} \newline
H^{\downarrow}_{t+B} = H^{\downarrow}_t + \mathbbm{1}_B K_{t:t+B} \in \mathbb{R}^{d_k}
$$

The equations are slightly more complicated but nothing crazy. We add a second recurrent state over the denominator and change our output rule to handle the denominator in both the first term, handling the previous tokens, and the second term, handling the tokens within this block. Note that $\mathbbm{1}_B$ is a vector of $B$ ones, creating a summation over the B axis. The multiplication on the right in the denominator is like the summation in softmax attention, a summation over the columns for each row.






```bib
@tqilt Transformer Quality in Linear Time - https://arxiv.org/abs/2202.10447

@retnet Retentive Network: A Successor to Transformer for Large Language Models - https://arxiv.org/abs/2307.08621

@mamba2 Transformers are SSMs: Generalized Models and Efficient Algorithms Through Structured State Space Duality - https://arxiv.org/abs/2405.21060
```