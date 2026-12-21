use battle_engine::{
    features::{Features, WIDTH},
    guidance::Guidance,
    illusion,
    model::Network,
    protocol,
    search::{self, Options},
    value::Value,
};
use pikapro_rl::encode::{Encoder, ViewCtx};
use std::{error::Error, path::Path};

fn pop(args: &mut Vec<String>, key: &str) -> Result<Option<String>, String> {
    let Some(i) = args.iter().position(|a| a == key) else {
        return Ok(None);
    };
    if i + 1 >= args.len() {
        return Err(format!("Expected a value for {key}"));
    }
    args.remove(i);
    Ok(Some(args.remove(i)))
}
fn weight(args: &mut Vec<String>, key: &str, default: f32) -> Result<f32, Box<dyn Error>> {
    let Some(s) = pop(args, key)? else {
        return Ok(default);
    };
    let v = s.parse()?;
    if !(0.0..=1.).contains(&v) {
        return Err(format!("Invalid weight for {key}").into());
    }
    Ok(v)
}

fn main() -> Result<(), Box<dyn Error>> {
    let mut args: Vec<_> = std::env::args().skip(1).collect();
    // Transferring a Random Battle checkpoint is an explicit experiment.
    // OU-specific weights must always match the OU header. Either option
    // restricts this worker to OU requests only.
    let transfer = if let Some(i) = args.iter().position(|a| a == "--ou-transfer") {
        args.remove(i);
        true
    } else {
        false
    };
    let ou_policy = pop(&mut args, "--ou-policy")?;
    let ou_value = pop(&mut args, "--ou-value")?;
    let ou = transfer || ou_policy.is_some() || ou_value.is_some();
    let policy = pop(&mut args, "--policy")?
        .map(|p| Network::load(Path::new(&p)))
        .transpose()?;
    let value = pop(&mut args, "--value")?
        .map(|p| Value::load(Path::new(&p)))
        .transpose()?;
    if ou && !transfer && (policy.is_some() || value.is_some()) {
        return Err("Random Battle weights require explicit --ou-transfer".into());
    }
    if (policy.is_some() && ou_policy.is_some()) || (value.is_some() && ou_value.is_some()) {
        return Err("Use one policy and one evaluator".into());
    }
    let policy = match ou_policy {
        Some(p) => Some(Network::load_for(Path::new(&p), "gen9ou")?),
        None => policy,
    };
    let value = match ou_value {
        Some(p) => Some(Value::load_for(Path::new(&p), "gen9ou")?),
        None => value,
    };
    let committee = match (
        pop(&mut args, "--ou-member-a")?,
        pop(&mut args, "--ou-member-b")?,
    ) {
        (None, None) => None,
        (Some(a), Some(b)) if ou && policy.is_some() && a != b => Some([
            Network::load_for(Path::new(&a), "gen9ou")?,
            Network::load_for(Path::new(&b), "gen9ou")?,
        ]),
        _ => return Err("Supply two different OU member files with a primary OU policy".into()),
    };
    let policy_weight = weight(&mut args, "--policy-weight", 0.57)?;
    let rival_weight = weight(&mut args, "--rival-weight", 0.3)?;
    let reply_weight = weight(&mut args, "--reply-weight", 0.)?;
    if reply_weight > 0. && policy.is_none() {
        return Err("Opponent projection needs a policy".into());
    }
    let blend = weight(&mut args, "--blend", 0.65)?;
    let options = Options::parse(&args)?;
    search::configure(&options)?;
    let decide = |pos: protocol::Position<'_>| {
        let prediction = policy
            .as_ref()
            .filter(|_| pos.legal.len() > 1)
            .map(|model| {
                let mut view = pos.channel.view();
                let inferred = options
                    .illusion
                    .then(|| {
                        let ctx = ViewCtx::new(&view, pos.channel.tables());
                        illusion::project(&ctx, pos.history)
                    })
                    .flatten();
                if let Some(public) = inferred.as_deref() {
                    view.public = public;
                }
                let mut x = [0.; WIDTH];
                Features.encode(&view, pos.channel.tables(), &mut x);
                battle_engine::ensemble::predict(
                    model,
                    committee.as_ref(),
                    &x,
                    &protocol::mask(pos.legal),
                )
            });
        let guidance = Guidance {
            prediction,
            reply: policy
                .as_ref()
                .filter(|_| reply_weight > 0.)
                .map(|p| (p, reply_weight)),
            value: value.as_ref(),
            policy_weight,
            rival_weight,
            blend,
        };
        search::search(pos, &options, &guidance)
    };
    if ou {
        protocol::run_ou(options.illusion, decide);
    } else {
        protocol::run_projected(options.illusion, decide);
    }
    Ok(())
}
