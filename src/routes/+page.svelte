<script>
	import Seo from '#lib/components/seo.svelte';

	const meImg = 'https://eggs.yaytso.art/tokens/egg-token.png';

	// Fixed per-letter numbers (not random, so server and browser render the same), giving each
	// letter its own slow, out-of-step cycle. A few letters also turn over into their mirror image.
	const turners = new Set([2, 8, 11]);
	const words = ['ariel', 'klevecz'].map((word, w, all) => {
		const offset = all.slice(0, w).join('').length;
		return [...word].map((char, c) => {
			const i = offset + c;
			return {
				char,
				turn: turners.has(i),
				dur: 11 + ((i * 37) % 9),
				delay: -((i * 53) % 23),
				lift: (((i * 29) % 7) - 3) * 0.012
			};
		});
	});
</script>

<Seo title="Ariel Klevecz" description="Ariel Klevecz - Mad Scientist" image={meImg} />

<svelte:head>
	<link rel="preconnect" href="https://fonts.googleapis.com" />
	<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin="anonymous" />
	<link
		href="https://fonts.googleapis.com/css2?family=IM+Fell+English:ital@0;1&display=swap"
		rel="stylesheet"
	/>
</svelte:head>

<div class="home">
	<img class="photo" src="/images/home/ariel.jpg" alt="" aria-hidden="true" />

	<div class="sigil">
		<h1 class="name" aria-label="Ariel Klevecz">
			{#each words as letters}
				<span class="word" aria-hidden="true">
					{#each letters as { char, turn, dur, delay, lift }}
						<span
							class="letter"
							class:turn
							style:--dur="{dur}s"
							style:--delay="{delay}s"
							style:--lift="{lift}em">{char}</span
						>
					{/each}
				</span>
			{/each}
		</h1>
		<p class="name reflection" aria-hidden="true">
			{#each words as letters}
				<span class="word">
					{#each letters as { char, turn, dur, delay, lift }}
						<span
							class="letter"
							class:turn
							style:--dur="{dur}s"
							style:--delay="{delay}s"
							style:--lift="{lift}em">{char}</span
						>
					{/each}
				</span>
			{/each}
		</p>
	</div>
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
		/* Dark enough that the inverted letters always come out pale. */
		filter: blur(clamp(8px, 1.3vmax, 22px)) brightness(0.5) contrast(1.15);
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

	.sigil {
		position: relative;
		display: flex;
		flex-direction: column;
		align-items: center;
		/* White in "difference" mode inverts whatever part of the photo sits behind a letter. */
		mix-blend-mode: difference;
		color: #fff;
	}

	.name {
		display: flex;
		flex-wrap: wrap;
		justify-content: center;
		gap: 0 0.6em;
		margin: 0;
		padding: 0 16px;
		font-family: 'IM Fell English', 'Iowan Old Style', Georgia, serif;
		font-weight: 400;
		font-size: clamp(40px, 9vw, 140px);
		line-height: 1.1;
		letter-spacing: 0.22em;
		text-align: center;
		text-transform: none;
	}

	/* The name again, upside down and dim, like a reflection on still water. */
	.reflection {
		transform: scaleY(-1);
		margin-top: -0.12em;
		opacity: 0.22;
		filter: blur(2px);
		-webkit-mask-image: linear-gradient(to top, #000, transparent 70%);
		mask-image: linear-gradient(to top, #000, transparent 70%);
	}

	.word {
		display: inline-flex;
		white-space: nowrap;
	}

	.letter {
		display: inline-block;
		transform: translateY(var(--lift));
		animation: drift-letter var(--dur) ease-in-out infinite;
		animation-delay: var(--delay);
	}

	.letter.turn {
		animation-name: turn-letter;
	}

	@keyframes drift-letter {
		0%,
		100% {
			transform: translateY(var(--lift));
			filter: blur(0);
			opacity: 1;
		}
		40% {
			transform: translateY(calc(var(--lift) - 0.06em)) rotate(-2deg);
		}
		55% {
			filter: blur(3px);
			opacity: 0.55;
		}
		70% {
			transform: translateY(calc(var(--lift) + 0.04em)) rotate(1.5deg);
			filter: blur(0);
			opacity: 1;
		}
	}

	/* Some letters slowly turn over and sit mirrored for a while before turning back. */
	@keyframes turn-letter {
		0%,
		30%,
		100% {
			transform: translateY(var(--lift)) rotateY(0deg);
			filter: blur(0);
		}
		42% {
			filter: blur(2px);
		}
		50%,
		80% {
			transform: translateY(var(--lift)) rotateY(180deg);
			filter: blur(0);
		}
	}

	@media (prefers-reduced-motion: reduce) {
		.photo,
		.letter {
			animation: none;
		}
	}
</style>
