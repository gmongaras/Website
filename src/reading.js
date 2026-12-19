export const books = [
    {
        title: 'The Theoretical Minimum: What You Need to Know to Start Doing Physics',
        author: 'Leonard Susskind and George Hrabovsky',
    },
    {
        title: 'Reinforcement Learning: An Introduction (2nd ed.)',
        author: 'Richard S. Sutton and Andrew G. Barto',
        links: [
            { label: 'PDF', href: '/reading/books/reinforcement_learning.pdf' },
        ],
    },
    {
        title: 'Numerical Linear Algebra',
        author: 'Lloyd N. Trefethen and David Bau III',
        links: [
            { label: 'PDF', href: '/reading/books/numerical_linear_algebra.pdf' },
        ],
    },
    {
		title: 'Elementary Applied Topology',
		author: 'Robert Ghrist',
		note: "A brutal introduction to topology. I got part way through with some friends during my Bachelor's",
		links: [
			{ label: 'PDF', href: '/reading/books/topology_ghrist.pdf' },
		],
	},
]

export const papers = [
    {
        "title": "Physics of Language Models: Part 4.2, Canon Layers at Scale where Synthetic Pretraining Resonates in Reality",
        "author": "Zeyuan Allen-Zhu",
        "href": "https://arxiv.org/abs/2611.24963",
        "links": [
            {
                "label": "PDF",
				"href": "/reading/papers/physics_of_language_models_part_4_2.pdf"
            }
        ]
    },
    {
        title: 'An Introduction to Flow Matching and Diffusion Models',
        author: 'Peter Holderrieth and Ezra Erives',
        note: 'A really good intro into the math of diffusion models.',
        href: 'https://arxiv.org/abs/2506.02070',
        links: [
            { label: 'PDF', href: '/reading/papers/intro_to_dms.pdf' },
        ],
    },
    {
        title: 'Gated Delta Networks: Improving Mamba2 with Delta Rule',
        author: 'Songlin Yang, Jan Kautz, and Ali Hatamizadeh',
        href: 'https://arxiv.org/abs/2412.06464',
        links: [
            { label: 'PDF', href: '/reading/papers/gated_delta_networks.pdf' },
        ],
    },
    {
		title: 'Transformers are SSMs: Generalized Models and Efficient Algorithms Through Structured State Space Duality',
		author: 'Tri Dao and Albert Gu',
		href: 'https://arxiv.org/abs/2405.21060',
		links: [
			{ label: 'PDF', href: '/reading/papers/mamba2.pdf' },
		],
	},
    {
        title: 'Transformers are RNNs: Fast Autoregressive Transformers with Linear Attention',
        author: 'Angelos Katharopoulos, Apoorv Vyas, Nikolaos Pappas, and François Fleuret',
        href: 'https://arxiv.org/abs/2006.16236',
        links: [
            { label: 'PDF', href: '/reading/papers/transformers_are_rnns.pdf' },
        ],
    },
	{
		title: 'Attention Is All You Need',
		author: 'Ashish Vaswani, Noam Shazeer, Niki Parmar, et al.',
		note: 'Obviously a fantastic paper. Attention is all we need after all.',
		href: 'https://arxiv.org/abs/1706.03762',
		links: [
			{ label: 'PDF', href: '/reading/papers/attention_is_all_you_need.pdf' },
		],
	},
]

export const blogs = [
	{
		title: 'The Tensor Calculus You Need for Deep Learning',
		author: 'Josh Levy-Kramer',
		href: 'https://robotchinwag.com/posts/the-tensor-calculus-you-need-for-deep-learning/',
	},
	{
		title: 'Mamba-3 Part 1 (Blog)',
		author: 'Kevin Y. Li, Aakash Lahoti, Berlin Chen, Caitlin Wang, Aviv Bick, J. Zico Kolter, Tri Dao, and Albert Gu',
		href: 'https://goombalab.github.io/blog/2026/mamba3-part1/',
	},
	{
		title: 'The Ultra-Scale Playbook',
		note: 'The ultimate guide to training LLMs on large GPU clusters.',
		href: 'https://huggingface.co/spaces/nanotron/ultrascale-playbook',
		links: [
			{ label: 'PDF', href: '/reading/blogs/ultrascale_playbook.pdf' },
		],
	},
]

export const courses = [
	{
		title: 'Stanford EE263 - Introduction to Linear Dynamical Systems',
		note: 'Stanford Engineering Everywhere · Fall 2006',
		href: 'https://see.stanford.edu/Course/EE263/63',
	},
	{
		title: '8.02: Physics II: Electricity and Magnetism',
		note: 'MIT OpenCourseWare · Spring 2019',
		href: 'https://ocw.mit.edu/courses/8-02-physics-ii-electricity-and-magnetism-spring-2019/',
	},
	{
		title: '8.01SC: Classical Mechanics',
		note: 'MIT OpenCourseWare · Fall 2016',
		href: 'https://ocw.mit.edu/courses/8-01sc-classical-mechanics-fall-2016/',
	},
	{
		title: 'CS234: Reinforcement Learning',
		note: 'Stanford Online · Spring 2024 · Emma Brunskill',
		href: 'https://www.youtube.com/playlist?list=PLoROMvodv4rN4wG6Nk6sNpTEbuOSosZdX',
	},
	{
		title: 'CS224W: Machine Learning with Graphs',
		note: 'Stanford Online · 2021',
		href: 'https://www.youtube.com/playlist?list=PLoROMvodv4rPLKxIpqhjhPgdQy7imNkDn',
	},
]