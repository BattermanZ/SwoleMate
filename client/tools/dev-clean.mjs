// `just dev-clean`: remove the server's own output from the Rust build folder.
//
// Several projects can share one Rust build folder (`CARGO_TARGET_DIR`, or
// `target-dir` in cargo's own settings), and a plain `cargo clean` empties it
// for all of them. So:
//
// - in a folder outside the checkout, only the server's own package goes. The
//   libraries it uses stay, because another project may be using the same ones.
// - in a folder inside the checkout, everything goes.
//
// Cargo finds part of a package's output by the name of its programs and test
// files alone, so a test file called `api` would take every other project's
// `api` with it. In a shared folder, such a name is refused.
//
// Cargo is asked where the folder is and does the removing, because the way
// it lays the folder out changes between versions.

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { ROOT, ToolError, isInside, run } from './common.mjs';

await run(([checkout = ROOT]) => {
	// From the server's folder, as the build runs: cargo looks for its settings
	// from the folder it is started in.
	const cwd = path.join(checkout, 'server');
	const cargo = (args, options) => {
		try {
			return execFileSync('cargo', [...args, '--offline'], { cwd, ...options });
		} catch {
			throw new ToolError(`\`cargo ${args.join(' ')}\` failed; nothing after it was removed`);
		}
	};

	const about = JSON.parse(
		cargo(['metadata', '--no-deps', '--format-version', '1'], { encoding: 'utf8' })
	);
	const folder = about.target_directory;
	const [{ name, targets }] = about.packages;
	if (!fs.existsSync(folder)) {
		console.log(`nothing to clean: ${folder} does not exist`);
		return;
	}

	if (isInside(folder, checkout)) {
		cargo(['clean'], { stdio: 'inherit' });
		console.log(`emptied ${folder}, which belongs to this checkout alone`);
		return;
	}
	const own = name.replaceAll('-', '_');
	const stray = targets.find((target) => !target.name.replaceAll('-', '_').startsWith(own));
	if (stray) {
		throw new ToolError(
			`nothing was removed: ${folder} is shared, and another project may have a "${stray.name}" too. ` +
				`Name it ${own}_${stray.name} in server/Cargo.toml, as [[test]] does for tests/api.rs.`
		);
	}
	for (const profile of ['dev', 'release']) {
		cargo(['clean', '--package', name, '--profile', profile], { stdio: 'inherit' });
	}
	console.log(`removed ${name} from ${folder}, and left the libraries it uses`);
});
