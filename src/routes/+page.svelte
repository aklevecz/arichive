<script>
	import Seo from '#lib/components/seo.svelte';

	const meImg = 'https://eggs.yaytso.art/tokens/egg-token.png';

	// One entry per word so a word never breaks across lines; `i` staggers the animation.
	const words = ['ariel', 'klevecz'].map((word, w, all) => {
		const offset = all.slice(0, w).join('').length;
		return [...word].map((char, c) => ({ char, i: offset + c }));
	});
</script>

<Seo title="Ariel Klevecz" description="Ariel Klevecz - Mad Scientist" image={meImg} />

<div class="home">
	<img class="photo" src="/images/home/ariel.jpg" alt="" aria-hidden="true" />

	<h1 class="name" aria-label="Ariel Klevecz">
		{#each words as letters}
			<span class="word" aria-hidden="true">
				{#each letters as { char, i }}
					<span class="letter" style:--i={i} data-char={char}>{char}</span>
				{/each}
			</span>
		{/each}
	</h1>
</div>

<style>
	.home {
		position: fixed;
		inset: 0;
		display: grid;
		place-items: center;
		overflow: hidden;
		background: #111;
	}

	/* The photo bleeds past the edges so the blur doesn't leave a soft frame. */
	.photo {
		position: absolute;
		inset: -6vmax;
		width: calc(100% + 12vmax);
		height: calc(100% + 12vmax);
		object-fit: cover;
		object-position: 50% 25%;
		/* Blur scales with the screen so phones and desktops look equally soft. */
		filter: blur(clamp(8px, 1.3vmax, 22px)) brightness(0.85) contrast(1.1);
		animation: drift 24s ease-in-out infinite alternate;
	}

	@keyframes drift {
		from {
			transform: scale(1.04) rotate(-0.6deg);
		}
		to {
			transform: scale(1.12) rotate(0.6deg) translate(-1%, 1%);
		}
	}

	.name {
		position: relative;
		display: flex;
		flex-wrap: wrap;
		justify-content: center;
		gap: 0 0.28em;
		margin: 0;
		padding: 0 16px;
		font-family: 'Helvetica Neue', Arial, sans-serif;
		font-weight: 900;
		font-size: clamp(56px, 15vw, 220px);
		line-height: 1;
		letter-spacing: -0.04em;
		text-align: center;
		text-transform: none;
	}

	.word {
		display: inline-flex;
		white-space: nowrap;
	}

	/* Each letter is three layers: the span keeps the layout and the wobble, ::before is a
	   red/cyan misprint ghost underneath, ::after is the rainbow on top. */
	.letter {
		position: relative;
		display: inline-block;
		color: transparent;
		filter: drop-shadow(0 0.03em 0.05em rgba(0, 0, 0, 0.45));
		animation: wave 3.6s ease-in-out infinite;
		animation-delay: calc(var(--i) * -0.22s);
	}

	.letter::before,
	.letter::after {
		content: attr(data-char);
		position: absolute;
		inset: 0;
	}

	.letter::before {
		color: rgba(255, 0, 90, 0.85);
		text-shadow: -0.07em 0 rgba(0, 210, 255, 0.85);
		animation: split 2.8s ease-in-out infinite;
		animation-delay: calc(var(--i) * -0.17s);
	}

	.letter::after {
		background: linear-gradient(
			115deg,
			#ff00b8,
			#ffd400,
			#00e5ff,
			#6a00ff,
			#ff5a00,
			#ff00b8
		);
		background-size: 600% 100%;
		background-position: calc(var(--i) * 8%) 50%;
		-webkit-background-clip: text;
		background-clip: text;
		animation: shimmer 7s linear infinite;
		animation-delay: calc(var(--i) * -0.35s);
	}

	@keyframes wave {
		0%,
		100% {
			transform: translateY(0) skewX(0deg) scaleY(1);
		}
		25% {
			transform: translateY(-0.08em) skewX(-6deg) scaleY(1.06);
		}
		75% {
			transform: translateY(0.06em) skewX(5deg) scaleY(0.95);
		}
	}

	@keyframes shimmer {
		to {
			background-position: calc(var(--i) * 8% + 120%) 50%;
		}
	}

	@keyframes split {
		0%,
		100% {
			transform: translate(0.02em, 0);
		}
		50% {
			transform: translate(0.08em, -0.03em);
		}
	}

	@media (prefers-reduced-motion: reduce) {
		.photo,
		.letter,
		.letter::before,
		.letter::after {
			animation: none;
		}
		.letter::before {
			transform: translate(0.04em, 0);
		}
	}
</style>
