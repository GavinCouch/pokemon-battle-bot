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
    // Format-specific weights must always match the battle header. Either
    // option restricts this worker to the selected format only.
    let mut transfer = false;
    for flag in ["--ou-transfer", "--transfer"] {
        if let Some(i) = args.iter().position(|a| a == flag) {
            args.remove(i);
            transfer = true;
        }
    }
    let explicit_format = pop(&mut args, "--format")?;
    let ou_policy = pop(&mut args, "--ou-policy")?;
    let ou_value = pop(&mut args, "--ou-value")?;
    let format_policy = pop(&mut args, "--format-policy")?;
    let format_value = pop(&mut args, "--format-value")?;
    if (ou_policy.is_some() && format_policy.is_some())
        || (ou_value.is_some() && format_value.is_some())
    {
        return Err("Use one policy and one evaluator".into());
    }
    let restricted_format: Option<String> = if let Some(f) = explicit_format {
        Some(f)
    } else if transfer || ou_policy.is_some() || ou_value.is_some() {
        Some("gen9ou".into())
    } else {
        None
    };
    let scoped_policy = format_policy.or(ou_policy);
    let scoped_value = format_value.or(ou_value);
    let raw_policy = pop(&mut args, "--policy")?;
    let raw_value = pop(&mut args, "--value")?;
    if (raw_policy.is_some() && scoped_policy.is_some())
        || (raw_value.is_some() && scoped_value.is_some())
    {
        return Err("Use one policy and one evaluator".into());
    }
    let (policy, value) = match restricted_format.as_deref() {
        Some(fmt) => {
            if !transfer
                && scoped_policy.is_none()
                && scoped_value.is_none()
                && fmt == "gen9ou"
                && (raw_policy.is_some() || raw_value.is_some())
                && std::env::args().all(|a| a != "--format")
            {
                return Err("Random Battle weights require explicit --ou-transfer".into());
            }
            if (scoped_policy.is_some() || scoped_value.is_some())
                && !transfer
                && (raw_policy.is_some() || raw_value.is_some())
            {
                return Err("Random Battle weights require explicit --ou-transfer".into());
            }
            let policy = match (scoped_policy, raw_policy) {
                (Some(p), _) => Some(Network::load_for(Path::new(&p), fmt)?),
                (None, Some(p)) if transfer => Some(Network::load(Path::new(&p))?),
                (None, Some(p)) => Some(Network::load_for(Path::new(&p), fmt)?),
                (None, None) => None,
            };
            let value = match (scoped_value, raw_value) {
                (Some(p), _) => Some(Value::load_for(Path::new(&p), fmt)?),
                (None, Some(p)) if transfer => Some(Value::load(Path::new(&p))?),
                (None, Some(p)) => Some(Value::load_for(Path::new(&p), fmt)?),
                (None, None) => None,
            };
            (policy, value)
        }
        None => {
            if scoped_policy.is_some() || scoped_value.is_some() {
                return Err("--format-policy and --format-value require --format".into());
            }
            let policy = raw_policy
                .map(|p| Network::load(Path::new(&p)))
                .transpose()?;
            let value = raw_value.map(|p| Value::load(Path::new(&p))).transpose()?;
            (policy, value)
        }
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
    if options.guided {
        battle_engine::priors::reserve();
    }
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
                let gimmick = protocol::format_gimmick(pos.channel.tables().format);
                model.predict(&x, &protocol::mask_for(pos.legal, gimmick))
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
    if let Some(fmt) = restricted_format.as_deref() {
        protocol::run_format(fmt, options.illusion, decide);
    } else {
        protocol::run_projected(options.illusion, decide);
    }
    Ok(())
}
