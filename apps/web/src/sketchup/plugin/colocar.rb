# encoding: UTF-8
module ParacatuMadeiras
  # Módulo na ponta do mouse: encosta na parede, no vizinho ou onde a pessoa clicar.
  class Colocar
    GIRA = [37, 39].freeze # setas para os lados
    TAB = 9

    def initialize(x, &pronto)
      @x = x
      @pronto = pronto
      m = x['m']
      @l, @a, @p, @z = m['l'].to_f, m['a'].to_f, (m['canto'] == 'L' && m['l2'] || m['p']).to_f, m['rodape'].to_f
      @giro = 0
      @direita = false
    end

    def activate
      @ip = Sketchup::InputPoint.new
      ajuda
    end

    def resume(view)
      ajuda
      view.invalidate
    end

    def deactivate(view)
      view.invalidate
    end

    def onCancel(_motivo, _view)
      Sketchup.active_model.select_tool(nil)
    end

    def onKeyDown(tecla, _rep, _flags, view)
      if GIRA.include?(tecla)
        @giro = (@giro + (tecla == 37 ? 90 : -90)) % 360
      elsif tecla == TAB
        @direita = !@direita
      else
        return false
      end
      achar(view, @mx, @my) if @mx
      view.invalidate
      true
    end

    def onMouseMove(_flags, x, y, view)
      @mx = x
      @my = y
      achar(view, x, y)
      view.tooltip = @vizinho ? 'Encostado no vizinho' : @ip.tooltip
      view.invalidate
    end

    def onLButtonDown(_flags, x, y, view)
      achar(view, x, y)
      return unless @onde
      i = Desenho.novo(view.model, @x, @onde)
      view.model.select_tool(nil)
      view.model.selection.clear
      view.model.selection.add(i)
      @pronto.call
    end

    def draw(view)
      @ip.draw(view) if @ip && @ip.valid? && !@vizinho
      return unless @onde
      c = cantos.map { |p| p.transform(@onde) }
      view.drawing_color = Sketchup::Color.new(37, 99, 235, 60)
      view.draw(GL_QUADS, [c[0], c[1], c[5], c[4]]) # a frente
      view.drawing_color = Sketchup::Color.new(37, 99, 235)
      view.line_width = 2
      view.draw(GL_LINES, [0, 1, 1, 2, 2, 3, 3, 0, 4, 5, 5, 6, 6, 7, 7, 4, 0, 4, 1, 5, 2, 6, 3, 7].map { |k| c[k] })
    end

    def getExtents
      b = Geom::BoundingBox.new
      b.add(cantos.map { |p| p.transform(@onde) }) if @onde
      b
    end

    # Cantos do módulo, começando pela frente de baixo.
    def cantos
      [0, @a].flat_map { |z| [[0, -@p, z], [@l, -@p, z], [@l, 0, z], [0, 0, z]] }.map { |p| Desenho.ponto(p) }
    end

    def achar(view, x, y)
      @vizinho = nil
      ph = view.pick_helper
      ph.do_pick(x, y)
      if (v = modulo_embaixo(ph))
        return if @ip.pick(view, x, y) && encostar(*v)
      end
      @ip.pick(view, x, y)
      return @onde = nil unless @ip.valid?
      p = @ip.position
      r = (na_parede || 0) + @giro
      @onde = pousar(p.x / Desenho::MM, p.y / Desenho::MM, r)
    end

    # O mouse segura o canto de trás da esquerda; com TAB, o da direita.
    def pousar(x, y, r)
      if @direita
        g = r * Math::PI / 180
        x -= Math.cos(g) * @l
        y -= Math.sin(g) * @l
      end
      Desenho.lugar(x, y, @z, r)
    end

    # Giro para ficar de costas para a parede apontada, virado para quem olha.
    def na_parede
      f = @ip.face
      return nil unless f
      n = f.normal.transform(@ip.transformation)
      return nil if n.length == 0 || (n.z / n.length).abs > 0.2
      olho = Sketchup.active_model.active_view.camera.direction
      n = n.reverse if n.dot(olho) > 0
      Math.atan2(n.x, -n.y) * 180 / Math::PI # a frente do módulo olha para -Y
    end

    def modulo_embaixo(ph)
      (0...ph.count).each do |i|
        c = ph.path_at(i) || []
        k = c.index { |e| Desenho.nosso?(e) }
        next unless k
        t = c[0..k].inject(Geom::Transformation.new) { |s, e| s * e.transformation }
        return [c[k], t]
      end
      nil
    end

    # Ao lado do módulo apontado, ou em cima/embaixo dele quando as alturas não batem.
    def encostar(ent, t)
      m = JSON.parse(ent.get_attribute(Desenho::D, 'm'))
      q = Desenho.medir(t)
      return false if q['torto'] || m['canto'] == 'L' || @x['m']['canto'] == 'L'
      l = m['l'].to_f
      u = @ip.position.transform(t.inverse).x / Desenho::MM
      mesma = @z < q['z'] + m['a'].to_f - 1 && q['z'] < @z + @a - 1
      du = if mesma then u > l / 2 ? l : -@l
           else u > l / 2 && @direita ? l - @l : 0 end
      g = q['r'] * Math::PI / 180
      @vizinho = ent
      @onde = Desenho.lugar(q['x'] + Math.cos(g) * du, q['y'] + Math.sin(g) * du, @z, q['r'])
      true
    end

    def ajuda
      Sketchup.status_text = "#{@x['nome']}: clique para colocar. Setas = girar. Tab = segurar pelo outro lado. Esc = cancelar."
    end
  end
end
