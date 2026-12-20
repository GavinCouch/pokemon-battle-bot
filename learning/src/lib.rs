//! Local vectorized rollouts. No networking or game seed in policy observations.
use battle_engine::features::{Features, WIDTH};
use numpy::{IntoPyArray, PyArray1, PyReadonlyArray1};
use pikapro::Format;
use pikapro_rl::{
    env::{EnvConfig, VecEnv},
    teams::generator,
    vec::{Autoreset, MaskLayout, Observation, Opponent, StepBuffers, SwitchBy, Teams},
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
    fn new(n: usize, threads: usize, bots: &str, seed: u64, max_turns: u16) -> PyResult<Self> {
        let format = Format::by_id("gen9randombattle").unwrap();
        let teams =
            generator(&format, Mode::Sets, Options::default()).map_err(PyValueError::new_err)?;
        let mut config = EnvConfig::new(format, n, Teams::Generator(teams));
        config.opponent = opponent(bots)?.into();
        config.seed = seed;
        config.max_turns = Some(max_turns);
        config.autoreset = Autoreset::SameStep;
        config.switch_by = SwitchBy::Position;
        config.observation = Observation::new(Features);
        config.masks = MaskLayout::Joint;
        config.randomize_sides = true;
        let games = VecEnv::new(config, threads).map_err(PyValueError::new_err)?;
        if games.shape().mask != 15 || games.shape().obs != WIDTH {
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
        Ok((
            b.obs.clone().into_pyarray(py),
            b.masks.clone().into_pyarray(py),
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
