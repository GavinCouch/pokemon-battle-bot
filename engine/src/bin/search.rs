use battle_engine::{
    protocol,
    search::{self, Heuristic, Options},
};

fn main() -> Result<(), String> {
    let opt = Options::parse(&std::env::args().skip(1).collect::<Vec<_>>())?;
    search::configure(&opt)?;
    protocol::run_projected(opt.illusion, |p| search::search(p, &opt, &Heuristic));
    Ok(())
}
