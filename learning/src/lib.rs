//! Local vectorized rollouts. No networking or game seed in policy observations.
use battle_engine::features::{Features, WIDTH};
use numpy::{IntoPyArray, PyArray1, PyReadonlyArray1};
use pikapro::Format;
use pikapro_rl::{
    env::{EnvConfig, VecEnv},
    teams::{generator, import_pool},
    vec::{
        Autoreset, MaskLayout, Observation, Opponent, PreviewMode, StepBuffers, SwitchBy, Teams,
    },
};
use pikapro_teams::{Mode, Options};
use pyo3::{
    exceptions::{PyRuntimeError, PyValueError},
    prelude::*,
};

#[pyclass]
struct Rollouts {
    games: VecEnv,
    batch: StepBuffers,
}

type Array<'py, T> = Bound<'py, PyArray1<T>>;
type Results<'py> = (
    Array<'py, f32>,
    Array<'py, bool>,
    Array<'py, f32>,
    Array<'py, u8>,
    Array<'py, bool>,
    Array<'py, i8>,
);

fn opponent(name: &str) -> PyResult<Opponent> {
    match name {
        "self" => Ok(Opponent::External),
        "simple" => Ok(Opponent::simple_heuristics()),
        "power" => Ok(Opponent::max_base_power()),
        "random" => Ok(Opponent::random()),
        _ => Err(PyValueError::new_err("Unknown opponent")),
    }
}

#[pymethods]
impl Rollouts {
    #[new]
    #[pyo3(signature=(n, threads, bots, seed, max_turns, ou_teams=None, format=None))]
    fn new(
        n: usize,
        threads: usize,
        bots: &str,
        seed: u64,
        max_turns: u16,
        ou_teams: Option<Vec<String>>,
        format: Option<&str>,
    ) -> PyResult<Self> {
        let mut config = if let Some(teams) = ou_teams {
            let fmt_id = format.unwrap_or("gen9ou");
            let format = Format::by_id(fmt_id)
                .ok_or_else(|| PyValueError::new_err(format!("Unsupported format {fmt_id}")))?;
            if fmt_id == "gen9championsou" {
                battle_engine::priors::champions_ou_priors();
            } else if fmt_id == "gen9ou" {
                battle_engine::priors::ou_priors();
            }
            let (pool, rejects) = import_pool(&teams, &format);
            if pool.is_empty() || !rejects.is_empty() {
                return Err(PyValueError::new_err(format!(
                    "Invalid OU team pool, first error: {:?}",
                    rejects.first()
                )));
            }
            let pool = std::sync::Arc::from(pool.into_boxed_slice());
            let mut config = EnvConfig::new(
                format,
                n,
                Teams::PerSide([std::sync::Arc::clone(&pool), pool]),
            );
            // The deployed lead selector owns preview. Train battles from
            // varied orders, including nonstandard leads.
            config.preview = PreviewMode::Random;
            config
        } else {
            let fmt_id = format.unwrap_or("gen9randombattle");
            let format = Format::by_id(fmt_id)
                .ok_or_else(|| PyValueError::new_err(format!("Unsupported format {fmt_id}")))?;
            let teams = generator(&format, Mode::Sets, Options::default())
                .map_err(PyValueError::new_err)?;
            EnvConfig::new(format, n, Teams::Generator(teams))
        };
        config.opponent = opponent(bots)?.into();
        config.seed = seed;
        config.max_turns = Some(max_turns);
        config.autoreset = Autoreset::SameStep;
        config.switch_by = SwitchBy::Position;
        config.observation = Observation::new(Features);
        config.masks = MaskLayout::Joint;
        config.randomize_sides = true;
        let games = VecEnv::new(config, threads).map_err(PyValueError::new_err)?;
        if games.space().joint_size != 15 || games.shape().obs != WIDTH {
            return Err(PyValueError::new_err("Incompatible move space"));
        }
        let batch = games.buffers();
        Ok(Self { games, batch })
    }

    fn reset<'py>(&mut self, py: Python<'py>, seed: u64) -> PyResult<Results<'py>> {
        self.games
            .reset(Some(seed), &mut self.batch.as_out())
            .map_err(PyRuntimeError::new_err)?;
        self.output(py)
    }

    fn step<'py>(
        &mut self,
        py: Python<'py>,
        actions: PyReadonlyArray1<'py, i64>,
    ) -> PyResult<Results<'py>> {
        self.games
            .step(actions.as_slice()?, &mut self.batch.as_out())
            .map_err(PyRuntimeError::new_err)?;
        self.output(py)
    }
}

impl Rollouts {
    fn output<'py>(&mut self, py: Python<'py>) -> PyResult<Results<'py>> {
        let errors = self.games.take_errors();
        if !errors.is_empty() {
            return Err(PyRuntimeError::new_err(format!(
                "Native rollout error: {errors:?}"
            )));
        }
        let b = &self.batch;
        // Joint masks put every possible preview order after the 15 turn
        // choices. Preview is already resolved by the environment.
        let width = self.games.shape().mask;
        let masks = if width == 15 {
            b.masks.clone()
        } else {
            let mut out = Vec::with_capacity(15 * b.needs_action.len());
            for row in b.masks.chunks_exact(width) {
                if row[15..].iter().any(|&x| x) {
                    return Err(PyRuntimeError::new_err("Unexpected team preview"));
                }
                out.extend_from_slice(&row[..15]);
            }
            out
        };
        Ok((
            b.obs.clone().into_pyarray(py),
            masks.into_pyarray(py),
            b.reward.clone().into_pyarray(py),
            b.end_reason.clone().into_pyarray(py),
            b.needs_action.clone().into_pyarray(py),
            b.winner.clone().into_pyarray(py),
        ))
    }
}

#[pymodule]
fn local_rollouts(m: &Bound<'_, PyModule>) -> PyResult<()> {
    m.add("WIDTH", WIDTH)?;
    m.add_class::<Rollouts>()?;
    Ok(())
}
