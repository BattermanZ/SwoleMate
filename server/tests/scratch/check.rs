use super::{env, Scratch, Settings, ENV_LOCK, KEYS};

#[test]
fn scratch_restores_process_settings() {
    let lock = ENV_LOCK.lock().unwrap_or_else(|p| p.into_inner());
    let _original = Settings::save();
    let cwd = env::current_dir().unwrap();

    for present in [true, false] {
        for key in KEYS {
            if present {
                env::set_var(key, format!("original-{key}"));
            } else {
                env::remove_var(key);
            }
        }
        let before = KEYS.map(env::var_os);
        {
            let _scratch = Scratch::new(&lock);
            assert_ne!(env::current_dir().unwrap(), cwd);
            assert_eq!(
                env::var("DATABASE_URL").unwrap(),
                "sqlite:database/swolemate.db"
            );
            env::set_var("AUTO_CLOSE_INACTIVITY_MINUTES", "10");
        }
        assert_eq!(env::current_dir().unwrap(), cwd);
        for (key, old) in KEYS.into_iter().zip(before) {
            assert!(env::var_os(key) == old, "changed setting: {key}");
        }
    }
}
