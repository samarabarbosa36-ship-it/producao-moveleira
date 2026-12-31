# encoding: UTF-8
require 'json'
require 'tmpdir'

module ParacatuMadeiras
  # Desenha o que a janela manda. As contas das peças são todas da janela: aqui só entra ponto, face e cor.
  # O módulo guarda as medidas dele no próprio arquivo do SketchUp, então copiar, mover, apagar e desfazer são os do SketchUp.
  module Desenho
    D = 'paracatu'.freeze
    MM = 1.0 / 25.4
    module_function

    def ponto(p)
      Geom::Point3d.new(p[0] * MM, p[1] * MM, p[2] * MM)
    end

    # Uma operação = um Ctrl+Z. junto = entra na operação de antes.
    def operacao(model, nome, junto = false)
      model.start_operation(nome, true, false, junto)
      r = yield
      model.commit_operation
      r
    rescue StandardError
      model.abort_operation
      raise
    end

    # ---------- Cores ----------

    def cores_prontas(model)
      model.materials.map { |m| m.get_attribute(D, 'k') }.compact
    end

    def cores(model, lista)
      prontas = {}
      model.materials.each { |m| k = m.get_attribute(D, 'k'); prontas[k] = m if k }
      (lista || []).each do |c|
        next if prontas[c['k']]
        m = model.materials.add(c['nome'])
        m.color = Sketchup::Color.new(c['cor'])
        textura(m, c) if c['foto']
        m.set_attribute(D, 'k', c['k'])
        prontas[c['k']] = m
      end
      prontas
    end

    def textura(mat, c)
      tipo, dados = c['foto'].split(',', 2)
      arq = File.join(Dir.tmpdir, "paracatu-#{c['k'].gsub(/[^A-Za-z0-9]/, '')}.#{tipo.include?('png') ? 'png' : 'jpg'}")
      File.binwrite(arq, dados.unpack1('m'))
      mat.texture = arq
      mat.texture.size = [c['w'] * MM, c['h'] * MM] if mat.texture
    end

    # ---------- Peças ----------

    def face(ents, f, tintas)
      x = ents.add_face(f['p'].map { |p| ponto(p) })
      return unless x
      x.reverse! if x.normal.dot(Geom::Vector3d.new(*f['n'])) < 0
      m = tintas[f['m']]
      return unless m
      x.material = x.back_material = m
      return unless m.texture && f['uv']
      # Três pontos da face e onde cada um cai na foto: tamanho real e veio no comprimento da peça.
      pares = f['uv'].flat_map { |p, u, v| [ponto(p), Geom::Point3d.new(u, v, 0)] }
      [true, false].each { |lado| x.position_material(m, pares, lado) }
    rescue ArgumentError
      nil # face sem área: não faz falta no desenho
    end

    def malha(ents, x, tintas)
      m = Geom::PolygonMesh.new(x['v'].length, x['t'].length)
      ns = x['v'].map { |p| m.add_point(ponto(p)) }
      x['t'].each { |t| i = t.map { |k| ns[k] }; m.add_polygon(i) if i.uniq.length == 3 }
      ents.add_faces_from_mesh(m, 4 | 8, tintas[x['m']], tintas[x['m']]) # arestas de dentro lisas
    end

    def pecas(ents, lista, tintas)
      lista.each do |p|
        g = ents.add_group
        g.name = p['nome']
        g.set_attribute(D, 'peca', p['k']) if p['k']
        (p['f'] || []).each { |f| face(g.entities, f, tintas) }
        (p['malhas'] || []).each { |x| malha(g.entities, x, tintas) }
      end
    end

    # ---------- Módulos ----------

    # Lugar do módulo: canto de trás, à esquerda, na altura de baixo dele; r = giro em graus, visto de cima.
    def lugar(x, y, z, r)
      Geom::Transformation.translation(Geom::Vector3d.new(x * MM, y * MM, z * MM)) *
        Geom::Transformation.rotation(Geom::Point3d.new(0, 0, 0), Geom::Vector3d.new(0, 0, 1), r * Math::PI / 180)
    end

    def novo(model, x, onde)
      operacao(model, "Colocar #{x['nome']}") do
        tintas = cores(model, x['cores'])
        d = model.definitions.add("Paracatu #{x['nome']}")
        pecas(d.entities, x['pecas'], tintas)
        d.behavior.no_scale_mask = 127 # largura e altura mudam pela janela
        i = model.entities.add_instance(d, onde)
        gravar(i, x['m'])
        i
      end
    end

    def gravar(ent, m)
      ent.set_attribute(D, 'm', JSON.generate(m))
      ent.name = "M#{m['n']} #{m['nome']}"
    end

    # Refaz as peças sem tirar o módulo do lugar.
    def trocar(model, x, junto = false)
      achados = x['mods'].map { |q| [q, achar(model, q['id'])] }.select { |_, e| e }
      return if achados.empty?
      fechar(model)
      operacao(model, x['nome'] || 'Mudar módulo', junto) do
        tintas = cores(model, x['cores'])
        achados.each do |q, e|
          e = e.make_unique || e if e.definition.count_instances > 1
          ents = e.definition.entities
          velhas = ents.to_a
          pecas(ents, q['pecas'], tintas)
          ents.erase_entities(velhas)
          subir(e, q['sobe']) if q['sobe'] && q['sobe'] != 0
          endireitar(e, q['reto']) if q['reto']
          gravar(e, q['m'])
        end
        guardar_projeto(model, x['projeto']) if x['projeto']
      end
    end

    # Com um módulo aberto (dois cliques) o SketchUp conta os pontos pelo ambiente: fecha antes de desenhar nele.
    def fechar(model)
      return unless model.active_path
      s = escolhidos(model)
      model.active_path = nil
      model.selection.clear
      s.each { |e| model.selection.add(e) if e.valid? }
    end

    def subir(ent, mm)
      ent.transform!(Geom::Transformation.translation(Geom::Vector3d.new(0, 0, mm * MM)))
    end

    # Módulo esticado, tombado ou espelhado volta a ficar em pé, no mesmo canto.
    def endireitar(ent, r)
      o = ent.transformation.origin
      ent.transformation = lugar(o.x / MM, o.y / MM, o.z / MM, r)
    end

    def apagar(model, ids)
      fechar(model)
      es = ids.map { |i| achar(model, i) }.compact
      operacao(model, 'Tirar módulo') { es.each { |e| e.erase! if e.valid? } } if es.any?
    end

    def escolher(model, ids)
      fechar(model)
      s = model.selection
      s.clear
      ids.each { |i| e = achar(model, i); s.add(e) if e }
    end

    # ---------- O que há no arquivo ----------

    def nosso?(e)
      (e.is_a?(Sketchup::ComponentInstance) || e.is_a?(Sketchup::Group)) && !e.get_attribute(D, 'm').nil?
    end

    def recipiente?(e)
      e.is_a?(Sketchup::ComponentInstance) || e.is_a?(Sketchup::Group)
    end

    # Todos os módulos com o lugar deles no ambiente, também os que estão dentro de grupos.
    def todos(model)
      tem = {}
      ver = lambda do |ents, t, nivel, out|
        ents.each do |e|
          next unless recipiente?(e)
          if nosso?(e)
            out << [e, t * e.transformation]
          elsif nivel < 8 && tem[e.definition] != false
            antes = out.length
            ver.call(e.definition.entities, t * e.transformation, nivel + 1, out)
            tem[e.definition] = false if out.length == antes
          end
        end
        out
      end
      ver.call(model.entities, Geom::Transformation.new, 0, [])
    end

    # Grupo copiado divide as mesmas peças com o original: cada cópia com módulos dentro vira um grupo só dela.
    def separar(model)
      vistos = {}
      repetidos = []
      ver = lambda do |ents, nivel|
        ents.to_a.count do |e|
          next false unless recipiente?(e)
          next true if nosso?(e)
          next false if nivel > 7 || (vistos[e.definition] && vistos[e.definition] == :nada)
          repetidos << e if vistos[e.definition]
          next true if vistos[e.definition]
          vistos[e.definition] = ver.call(e.definition.entities, nivel + 1).zero? ? :nada : :tem
          vistos[e.definition] == :tem
        end
      end
      ver.call(model.entities, 0)
      return false if repetidos.empty?
      operacao(model, 'Separar cópias', true) { repetidos.each(&:make_unique) }
      true
    end

    # Cópia feita no SketchUp vem com o mesmo código e número: a mais nova ganha os dela.
    def numerar(model, lista)
      vistos = {}
      n = 0
      dados = lista.map do |e, t|
        m = JSON.parse(e.get_attribute(D, 'm')) rescue nil
        n = [n, m['n'].to_i].max if m
        [e, t, m]
      end.select { |x| x[2] }
      mudou = []
      dados.sort_by { |e, _, _| e.persistent_id }.each do |x|
        e, _, m = x
        if vistos[m['id']]
          m['id'] = codigo
          m['n'] = (n += 1)
          mudou << [e, m]
        end
        vistos[m['id']] = true
      end
      [dados, mudou]
    end

    def codigo
      Array.new(8) { rand(36).to_s(36) }.join
    end

    def achar(model, id)
      x = todos(model).find { |e, _| (JSON.parse(e.get_attribute(D, 'm'))['id'] rescue nil) == id }
      x && x[0]
    end

    # Posição em mm, giro e se está torto (esticado, tombado ou espelhado).
    def medir(t)
      a = t.to_a.map { |v| v / t.to_a[15] }
      x = a[0, 3]; y = a[4, 3]; z = a[8, 3]
      tam = [x, y, z].map { |v| Math.sqrt(v.sum { |q| q * q }) }
      det = x[0] * (y[1] * z[2] - y[2] * z[1]) - x[1] * (y[0] * z[2] - y[2] * z[0]) + x[2] * (y[0] * z[1] - y[1] * z[0])
      torto = tam.any? { |v| (v - 1).abs > 0.0005 } || det < 0 || (z[2] / tam[2]) < 0.99999
      { 'x' => a[12] / MM, 'y' => a[13] / MM, 'z' => a[14] / MM, 'r' => Math.atan2(x[1], x[0]) * 180 / Math::PI, 'torto' => torto }
    end

    # Com um módulo aberto o SketchUp não diz o lugar dele: vale o de antes de abrir.
    def onde(model, id, t)
      @lugares ||= {}
      aberto = (model.active_path || []).any? { |e| nosso?(e) }
      return @lugares[id] if aberto && @lugares[id]
      @lugares[id] = medir(t)
    end

    def escolhidos(model)
      return [] unless model
      l = model.selection.select { |e| nosso?(e) }
      # Dentro do módulo (dois cliques), ele continua sendo o escolhido.
      l = (model.active_path || []).select { |e| nosso?(e) } if l.empty?
      l
    end

    def peca_escolhida(model)
      e = model.selection.length == 1 ? model.selection.first : nil
      k = recipiente?(e) ? e.get_attribute(D, 'peca') : nil
      k || (model.active_path || []).map { |g| g.get_attribute(D, 'peca') }.compact.last
    end

    def projeto(model)
      JSON.parse(model.get_attribute(D, 'projeto') || 'null')
    rescue JSON::ParserError
      nil
    end

    def guardar_projeto(model, p)
      model.set_attribute(D, 'projeto', JSON.generate(p))
    end

    # escreve = pode numerar as cópias (nunca depois de um desfazer, para não perder o refazer).
    def estado(model, escreve = true)
      8.times { break unless separar(model) } if escreve && !model.active_path
      dados, mudou = numerar(model, todos(model).uniq { |e, _| e })
      operacao(model, 'Copiar módulo', true) { mudou.each { |e, m| gravar(e, m) } } if mudou.any? && escreve
      sel = escolhidos(model)
      { 'titulo' => model.title, 'projeto' => projeto(model), 'cores' => cores_prontas(model),
        'mods' => dados.map { |_, t, m| onde(model, m['id'], t).merge('m' => m) },
        'sel' => dados.select { |e, _, _| sel.include?(e) }.map { |_, _, m| m['id'] }, 'peca' => peca_escolhida(model) }
    end

    # Desenho solto do ambiente (rodapés, medidas), refeito quando algum módulo muda de lugar. k = o que está desenhado.
    def camada(model, tipo, nome, k, vazio)
      velhos = model.entities.select { |e| e.is_a?(Sketchup::Group) && e.get_attribute(D, tipo) }
      return if velhos.empty? && vazio
      return if velhos.length == 1 && velhos[0].get_attribute(D, tipo) == k
      operacao(model, nome, true) do
        velhos.each { |g| g.erase! if g.valid? }
        unless vazio
          g = model.entities.add_group
          g.name = nome
          g.set_attribute(D, tipo, k)
          yield g.entities
        end
      end
    end

    def rodapes(model, x)
      camada(model, 'rodape', 'Rodapés', x['k'], x['pecas'].empty?) { |ents| pecas(ents, x['pecas'], cores(model, x['cores'])) }
    end

    def cotas(model, x)
      camada(model, 'cotas', 'Medidas', x['k'], x['linhas'].empty?) do |ents|
        x['linhas'].each { |a, b, v| ents.add_dimension_linear(ponto(a), ponto(b), Geom::Vector3d.new(*v.map { |q| q * MM })) }
      end
    end
  end
end
