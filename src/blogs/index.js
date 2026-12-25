export const posts = [
  {
    slug: 'chunkwise_parallel',
    title: 'Chunkwise Parallel Linear Attention Algorithm',
    date: '2026-12-24',
    tags: ['Linear Attention', 'Attention', 'Transformers'],
    excerpt: "Explaining the chunkwise parallel linear attention algorithm.",
  },
  {
    slug: 'linear_attn',
    title: 'Linear Attention',
    date: '2026-11-29',
    updated: '2026-12-07',
    tags: ['Linear Attention', 'Attention', 'Transformers'],
    excerpt: 'Just talking about liner attention.',
  },
  {
    slug: 'diffusion-models',
    title: 'Diffusion Models - DDPMs, DDIMs, and Classifier Free Guidance',
    date: '2023-03-13',
    tags: ['Neural Networks', 'Diffusion models', 'DDIM', 'DDPM', 'Machine Learning'],
    excerpt: 'Explanation of how old diffusion models (DDPM and DDIM) work',
  },
  {
    slug: 'attn-masks',
    title: 'How Do Self-Attention Masks Work',
    date: '2022-10-27',
    tags: ['Neural Networks', 'Attention', 'Machine Learning', 'Self attention'],
    excerpt: 'Explanation of how different types of attention masks work in detail.',
  },
  {
    slug: 'ai-girlfriend',
    title: 'Coding a Virtual AI Girlfriend',
    date: '2023-02-12',
    tags: ['Neural Networks', 'AI Girlfriend', 'Machine Learning'],
    excerpt: 'Building an AI girlfriend using an old diffusion model and GPT 2 on subtitle data',
  },
  {
    slug: 'community-detection-neural-networks',
    title: 'Community Detection with Neural Networks',
    date: '2022-04-10',
    tags: ['Neural Networks', 'Graph Theory', 'Machine Learning', 'Research'],
    excerpt: 'Using neural networks to solve community detection problems faster and more accurately than traditional algorithms like Girvan-Newman.',
  },
]

const postLoaders = {
  chunkwise_parallel: () => import('./chunkwise_parallel.md?raw'),
  linear_attn: () => import('./linear_attention.md?raw'),
  'diffusion-models': () => import('./diffusion_models.md?raw'),
  'attn-masks': () => import('./attn_masks.md?raw'),
  'ai-girlfriend': () => import('./ai_girlfriend.md?raw'),
  'community-detection-neural-networks': () => import('./community_detection_nns.md?raw'),
}

export const loadPost = async (slug) => {
  const loader = postLoaders[slug]
  if (!loader) return null
  const module = await loader()
  const metadata = posts.find((post) => post.slug === slug)
  return metadata ? { ...metadata, body: module.default } : { body: module.default }
}
